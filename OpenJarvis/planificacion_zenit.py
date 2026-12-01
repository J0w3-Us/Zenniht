"""Planificación sobre el catálogo de prueba; no registra ventas ni pedidos externos."""
import hashlib
import json
import math
import re
import uuid
from datetime import date
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from difflib import SequenceMatcher

import db
from inventario_operativo import leer_productos, clave, ahora

PRIORIDAD = {'Estratégico': 1, 'Cuello de botella': 2, 'Apalancamiento': 3, 'No crítico': 4}
PRESUPUESTO_TEXTO = re.compile(
    r'\b(?:con\s+(?:un\s+)?)?(?:presupuesto|techo|hasta)(?:\s+(?:maximo|de|del))?'
    r'(?:\s+de)?\s*\$?\s*'
    r'(?P<monto>\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)(?![\d,.])'
    r'(?:\s*(?:mxn|pesos))?\b'
)


def resolver_producto_consulta(consulta, catalogo):
    """Busca nombres incompletos y erratas sin sustituir dosis ni elegir entre variantes."""
    consulta = str(consulta or '').strip()
    exactos = [p for p in catalogo if clave(p) == clave(consulta)]
    if len(exactos) == 1:
        return exactos[0]
    palabras = [t for t in clave(consulta).split() if t not in {
        'medicamento', 'producto', 'de', 'del', 'el', 'la', 'los', 'las', 'para'}]
    if not palabras or not any(t.isalpha() and len(t) >= 4 for t in palabras):
        raise ValueError('Escribe el nombre del medicamento o una parte reconocible de él.')
    opciones = []
    for nombre in catalogo:
        tokens = clave(nombre).split()
        # Los números y las unidades cortas se comparan exactamente: 50 mg no es 100 mg.
        if any(t not in tokens for t in palabras if not t.isalpha() or len(t) < 4):
            continue
        puntuaciones = []
        for palabra in palabras:
            if palabra in tokens:
                puntuaciones.append(1.0)
            elif len(palabra) >= 4 and any(t.startswith(palabra) for t in tokens if t.isalpha()):
                puntuaciones.append(.98)
            else:
                puntuaciones.append(max((SequenceMatcher(None, palabra, t).ratio()
                    for t in tokens if palabra.isalpha() and t.isalpha() and len(palabra) >= 5
                    and abs(len(t) - len(palabra)) <= 2), default=0))
        score = min(puntuaciones)
        if score >= .84:
            opciones.append((score, nombre))
    opciones.sort(key=lambda p: (-p[0], p[1]))
    if opciones and (len(opciones) == 1 or opciones[0][0] - opciones[1][0] >= .08):
        return opciones[0][1]
    if opciones:
        nombres = [p[1] for p in opciones[:5]]
        raise ValueError('Encontré varias opciones. Dime cuál presentación necesitas; puedes indicar solo la dosis o la variante junto al nombre:\n'
            + '\n'.join(f'- {n}' for n in nombres))
    raise ValueError(f'No encontré una coincidencia clara para «{consulta}». Indica otra parte del nombre o revisa el catálogo.')


def analizar_inventario(db_path=None):
    db.init_db(db_path)
    conn = db.get_connection(db_path)
    try:
        productos = leer_productos(conn)
        historia = {}
        for fila in conn.execute('''SELECT * FROM (
            SELECT producto, fecha, unidades_vendidas, existencia,
            ROW_NUMBER() OVER (PARTITION BY producto ORDER BY fecha DESC) AS n FROM ventas
        ) WHERE n <= 14 ORDER BY producto, fecha'''):
            historia.setdefault(fila['producto'], []).append(dict(fila))
        transito = {f['producto']: int(f['cantidad'] or 0) for f in conn.execute('''
            SELECT producto, SUM(cantidad_sugerida) AS cantidad FROM ordenes
            WHERE estado = 'emitida' GROUP BY producto''')}
        precios = {f['producto']: dict(f) for f in conn.execute('SELECT * FROM catalogo_precios')}
        predicciones = {f['producto']: dict(f) for f in conn.execute('SELECT * FROM predicciones')}
    finally:
        conn.close()
    resultado = []
    for nombre, p in productos.items():
        registros = historia.get(nombre, [])
        disponibles = [r for r in registros if r['existencia'] > 0]
        demanda = sum(r['unidades_vendidas'] for r in disponibles) / len(disponibles) if disponibles else None
        # No equiparar ausencia de historia o ventas cero a cobertura infinita.
        suficiente = len(registros) >= 7 and len(disponibles) >= 3 and demanda is not None and demanda > 0
        stock = int(p['existencia'])
        ultima_venta = registros[-1]['fecha'] if registros else None
        fecha_stock = str(p.get('actualizado_en') or ultima_venta or date.today().isoformat())[:10]
        cobertura = stock / demanda if suficiente else None
        lote = max(1, int(precios.get(nombre, {}).get('lote_minimo') or 1))
        necesidad = max(0, demanda * 10 - stock - transito.get(nombre, 0)) if suficiente else None
        cantidad = int(math.ceil(necesidad / lote) * lote) if necesidad is not None and necesidad > 0 and cobertura <= 7 else 0
        pred = predicciones.get(nombre)
        riesgo_tft = float(pred['probabilidad']) if pred and not p['operativo'] and pred['fecha_corte'] == ultima_venta else None
        nivel = 'agotado' if stock == 0 else ('sin_historial' if not suficiente else 'critico' if cobertura <= 3 else 'bajo' if cobertura <= 7 else 'suficiente')
        fila = {
            'producto': nombre, 'existencia': stock, 'presentacion': p.get('presentacion') or 'unidad de inventario',
            'cuadrante_kraljic': p['cuadrante_kraljic'], 'fecha_existencia': fecha_stock,
            'fecha_ultima_venta': ultima_venta, 'dias_historial': len(registros),
            'demanda_diaria': round(demanda, 3) if suficiente else None,
            'dias_cobertura': round(cobertura, 2) if cobertura is not None else None,
            'consumo_estimado_7d': round(demanda * 7, 2) if suficiente else None,
            'existencia_estimada_7d': round(max(0, stock - demanda * 7), 2) if suficiente else None,
            'unidades_en_transito': transito.get(nombre, 0), 'cantidad_sugerida': cantidad if suficiente else None,
            'riesgo_tft': riesgo_tft, 'nivel': nivel,
            'historial_anterior_al_stock': bool(ultima_venta and fecha_stock > ultima_venta),
            'motivo': ('Existencia agotada.' if stock == 0 else f'Cobertura estimada de {cobertura:.1f} días.' if suficiente else 'Sin historial suficiente para estimar consumo.'),
        }
        fila['revision'] = hashlib.sha256(json.dumps(fila, sort_keys=True).encode()).hexdigest()
        resultado.append(fila)
    resultado.sort(key=lambda p: (PRIORIDAD.get(p['cuadrante_kraljic'], 99), p['dias_cobertura'] if p['dias_cobertura'] is not None else math.inf, p['producto']))
    return {'productos': resultado, 'recomendaciones': [p for p in resultado if (p['cantidad_sugerida'] or 0) > 0],
        'horizonte_dias': 7, 'cobertura_objetivo_dias': 10,
        'sin_historial': sum(p['demanda_diaria'] is None for p in resultado),
        'nota': 'Escenario de cobertura con las últimas 14 observaciones de ventas disponibles y existencias actuales; no es una probabilidad TFT ni garantiza la demanda futura.'}


def actualizar_sugerencias(db_path=None):
    analisis = analizar_inventario(db_path)
    conn = db.get_connection(db_path)
    try:
        with conn:
            conn.execute('BEGIN IMMEDIATE')
            # Volver a calcular dentro de la transacción evita publicar un plan de stock previo.
            actual = leer_productos(conn)
            if any(actual[p['producto']]['existencia'] != p['existencia'] for p in analisis['productos']):
                raise ValueError('El inventario cambió durante el análisis. Vuelve a actualizarlo.')
            revisiones = {p['revision'] for p in analisis['recomendaciones']}
            for o in conn.execute("SELECT id, revision FROM ordenes WHERE origen='cobertura' AND estado='pendiente'").fetchall():
                if o['revision'] not in revisiones:
                    conn.execute("UPDATE ordenes SET estado='obsoleta' WHERE id=?", (o['id'],))
            for p in analisis['recomendaciones']:
                # Una aprobación no equivale a emitir un pedido ni a mercancía en tránsito.
                if conn.execute('SELECT id FROM ordenes WHERE producto=? AND revision=?', (p['producto'], p['revision'])).fetchone():
                    continue
                conn.execute("UPDATE ordenes SET estado='obsoleta' WHERE producto=? AND estado='pendiente'", (p['producto'],))
                conn.execute('''INSERT INTO ordenes (producto, cuadrante_kraljic, cantidad_sugerida,
                    probabilidad_desabasto, fecha_corte, origen, revision, motivo)
                    VALUES (?, ?, ?, ?, ?, 'cobertura', ?, ?)''',
                    (p['producto'], p['cuadrante_kraljic'], p['cantidad_sugerida'], p['riesgo_tft'] or 0,
                     p['fecha_existencia'], p['revision'], p['motivo']))
        return analisis
    finally:
        conn.close()


def _importe(valor):
    try:
        monto = Decimal(str(valor))
        if not monto.is_finite() or monto < 0 or monto > 1_000_000_000 or monto * 100 != (monto * 100).to_integral_value():
            raise ValueError()
        return int(monto * 100)
    except (ValueError, InvalidOperation):
        raise ValueError('El presupuesto debe ser un importe no negativo con hasta dos decimales.')


def cotizar(filas=None, techo_mxn=None, db_path=None, guardar=True):
    analisis = analizar_inventario(db_path)
    automatico = filas is None
    if automatico:
        filas = [{'producto': p['producto'], 'cantidad': p['cantidad_sugerida']} for p in analisis['recomendaciones']]
    if not isinstance(filas, list) or len(filas) > 200 or (not automatico and not filas):
        raise ValueError('La cotización admite hasta 200 productos.')
    conn = db.get_connection(db_path)
    try:
        catalogo = leer_productos(conn)
        precios = {f['producto']: dict(f) for f in conn.execute('SELECT * FROM catalogo_precios')}
    finally:
        conn.close()
    saldo = _importe(techo_mxn) if techo_mxn is not None else None
    tope = saldo
    financiadas, excluidas, vistos = [], [], set()
    for f in filas:
        nombre = str(f.get('producto') or '').strip()
        nombre = resolver_producto_consulta(nombre, catalogo)
        if nombre in vistos:
            raise ValueError(f'{nombre} está repetido. Agrupa sus cantidades.')
        vistos.add(nombre)
        cantidad = f.get('cantidad')
        if isinstance(cantidad, bool) or not str(cantidad).isdigit() or not 1 <= int(cantidad) <= 1000000:
            raise ValueError('Las cantidades deben ser enteros entre 1 y 1,000,000.')
        cantidad = int(cantidad)
        precio = precios.get(nombre, {})
        centavos = precio.get('precio_compra_centavos')
        banderas = []
        if not centavos or centavos <= 0:
            banderas.append('sin_precio')
        if precio.get('origen_precio') == 'demostracion_ficticio':
            banderas.append('precio_demostracion')
        if precio.get('origen_precio') == 'capturado_iva_pendiente':
            banderas.append('iva_por_definir')
        tasa = Decimal(str(precio.get('tasa_iva_pct') or 0))
        if not tasa.is_finite() or not 0 <= tasa <= 100:
            raise ValueError(f'La tasa de IVA de {nombre} no es válida.')
        subtotal = cantidad * int(centavos or 0)
        iva = int((Decimal(subtotal) * tasa / 100).quantize(Decimal('1'), rounding=ROUND_HALF_UP))
        total = subtotal + iva
        linea = {'producto': nombre, 'cantidad': cantidad, 'cantidad_sugerida': cantidad,
            'precio_compra_centavos': centavos, 'precio_unitario_mxn': centavos / 100 if centavos else None,
            'tasa_iva_pct': float(tasa), 'subtotal_centavos': subtotal, 'iva_centavos': iva, 'total_centavos': total,
            'subtotal_mxn': subtotal / 100, 'iva_mxn': iva / 100, 'total_mxn': total / 100,
            'proveedor': precio.get('proveedor_id'), 'banderas': banderas}
        if 'sin_precio' in banderas:
            linea['motivo_exclusion'] = 'Falta precio; importe no incluido en el total.'
            excluidas.append(linea)
        elif saldo is not None and total > saldo:
            linea['motivo_exclusion'] = 'Supera el presupuesto disponible.'
            excluidas.append(linea)
        else:
            financiadas.append(linea)
            if saldo is not None:
                saldo -= total
    subtotal = sum(f['subtotal_centavos'] for f in financiadas)
    iva = sum(f['iva_centavos'] for f in financiadas)
    documento = {'tipo': 'reabasto' if automatico else 'productos_solicitados',
        'resumen': {'fecha_corte': max((p['fecha_existencia'] for p in analisis['productos']), default=date.today().isoformat()),
            'subtotal_centavos': subtotal, 'iva_centavos': iva, 'total_centavos': subtotal + iva,
            'subtotal_mxn': subtotal / 100, 'iva_mxn': iva / 100, 'total_mxn': (subtotal + iva) / 100,
            'techo_presupuestal_mxn': tope / 100 if tope is not None else None,
            'lineas_financiadas': len(financiadas), 'lineas_no_financiadas': len(excluidas),
            'precios_demostracion': any('precio_demostracion' in f['banderas'] for f in financiadas + excluidas),
            'iva_por_confirmar': any('iva_por_definir' in f['banderas'] for f in financiadas + excluidas)},
        'financiadas': financiadas, 'no_financiadas': excluidas,
        'nota': 'Estimación con el catálogo de prueba. No es una oferta de proveedor ni emite pedidos. El IVA pendiente debe confirmarse.'}
    # Reutilizar una propuesta pendiente idéntica; una nueva petición tras una decisión
    # crea otro folio y conserva intacto el historial de la propuesta anterior.
    huella = hashlib.sha256(json.dumps(documento, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    if guardar and filas:
        conn = db.get_connection(db_path)
        try:
            payload = json.dumps(documento, sort_keys=True, ensure_ascii=False)
            with conn:
                conn.execute('BEGIN IMMEDIATE')
                fila = conn.execute("SELECT * FROM cotizaciones_zenit WHERE estado='pendiente' AND (huella=? OR documento_json=?) ORDER BY id DESC LIMIT 1", (huella, payload)).fetchone()
                if fila is None:
                    cursor = conn.execute('INSERT INTO cotizaciones_zenit (huella, documento_json, creado_en) VALUES (?, ?, ?)',
                        (huella + '-' + uuid.uuid4().hex, payload, ahora()))
                    fila = conn.execute('SELECT * FROM cotizaciones_zenit WHERE id=?', (cursor.lastrowid,)).fetchone()
            documento.update(id=fila['id'], folio=f"ZEN-{fila['id']:06d}", creado_en=fila['creado_en'],
                estado=fila['estado'], resuelto_en=fila['resuelto_en'])
        finally:
            conn.close()
    return documento


def consultar_cotizaciones(db_path=None, identificador=None, pendientes=False):
    db.init_db(db_path)
    conn = db.get_connection(db_path)
    try:
        if identificador is not None:
            filas = conn.execute('SELECT * FROM cotizaciones_zenit WHERE id=?', (identificador,)).fetchall()
        elif pendientes:
            filas = conn.execute("SELECT * FROM cotizaciones_zenit WHERE estado='pendiente' ORDER BY id DESC").fetchall()
        else:
            filas = conn.execute('SELECT * FROM cotizaciones_zenit ORDER BY id DESC LIMIT 30').fetchall()
        return [{**json.loads(f['documento_json']), 'id': f['id'], 'folio': f"ZEN-{f['id']:06d}", 'creado_en': f['creado_en'],
            'estado': f['estado'], 'resuelto_en': f['resuelto_en']} for f in filas]
    finally:
        conn.close()


def decidir_cotizacion(identificador, estado, db_path=None):
    if estado not in {'aprobada', 'rechazada'}:
        raise ValueError('Selecciona aceptar o rechazar la cotización.')
    db.init_db(db_path)
    conn = db.get_connection(db_path)
    try:
        with conn:
            conn.execute('BEGIN IMMEDIATE')
            fila = conn.execute('SELECT * FROM cotizaciones_zenit WHERE id=?', (identificador,)).fetchone()
            if fila is None:
                raise ValueError('No se encontró esa cotización.')
            if fila['estado'] != 'pendiente':
                raise ValueError('Esta cotización ya fue revisada. Actualiza Sugerencias para consultar su estado.')
            documento = json.loads(fila['documento_json'])
            if estado == 'aprobada' and not documento['financiadas']:
                raise ValueError('La cotización no tiene partidas con importe válido para aceptar. Corrige precios o presupuesto y genera otra.')
            conn.execute('UPDATE cotizaciones_zenit SET estado=?, resuelto_en=? WHERE id=? AND estado=\'pendiente\'',
                (estado, ahora(), identificador))
    finally:
        conn.close()
    return consultar_cotizaciones(db_path, identificador)[0]


def consultar_movimientos(db_path=None, producto=''):
    db.init_db(db_path)
    conn = db.get_connection(db_path)
    try:
        candidatos = [p for p in leer_productos(conn) if clave(p) == clave(producto) or clave(p).startswith(clave(producto) + ' ')] if producto else []
        if producto and len(candidatos) != 1:
            raise ValueError('Indica un medicamento existente sin ambigüedad.')
        return [dict(f) for f in conn.execute('SELECT * FROM movimientos_inventario WHERE (? = \'\' OR producto=?) ORDER BY id DESC LIMIT 50', (producto, candidatos[0] if candidatos else ''))]
    finally:
        conn.close()


def cotizar_desde_texto(texto, db_path=None):
    from politica_agente import normalizar
    limpio = normalizar(texto)
    techo_match = PRESUPUESTO_TEXTO.search(limpio)
    techo = techo_match.group('monto').replace(',', '') if techo_match else None
    cuerpo = (limpio[:techo_match.start()] + limpio[techo_match.end():] if techo_match else limpio)
    cuerpo = cuerpo.strip(' \t\r\n¿?¡!')
    # Extraer el contenido a partir de la intención, sin tratar el saludo o el verbo
    # introductorio como parte del medicamento ("quiero una cotización de...").
    inicio = re.search(r'\b(?:cotizacion(?:es)?|cotiza(?:me|r)?|presupuesto)\b(?:\s+(?:de|del|para))?\s*', cuerpo)
    if inicio:
        cuerpo = cuerpo[inicio.end():]
    cuerpo = re.sub(r'[,\s]*(?:por favor|gracias)[.!]*$', '', cuerpo).strip(' :')
    palabras = set(cuerpo.split())
    genericas = {'el', 'la', 'los', 'las', 'de', 'del', 'para', 'todos', 'todas', 'reabasto', 'reabastecimiento',
        'sugeridas', 'sugeridos', 'sugerido', 'sugerida', 'necesidades', 'compras', 'compra',
        'productos', 'medicamentos', 'inventario', 'actual', 'pendientes', 'pendiente'}
    pide_reabasto = bool(palabras & {'reabasto', 'reabastecimiento', 'sugeridas', 'sugeridos', 'necesidades', 'compras'}) and palabras <= genericas
    pide_catalogo_con_presupuesto = techo is not None and bool(palabras & {'medicamentos', 'productos', 'inventario'}) and palabras <= genericas
    if pide_reabasto or pide_catalogo_con_presupuesto:
        return cotizar(techo_mxn=techo, db_path=db_path)
    if not cuerpo:
        raise ValueError('¿Qué medicamento y cuántas unidades necesitas cotizar? También puedes pedir una cotización del reabasto sugerido.')
    # Tolerar artículos redundantes antes del número: "un 10 cajas", "unas 20 cajas".
    cuerpo = re.sub(r'^(?:un|una|unos|unas)\s+(?=\d+\s)', '', cuerpo)
    if not re.match(r'^\d+\s', cuerpo):
        db.init_db(db_path)
        conn = db.get_connection(db_path)
        try:
            nombre = resolver_producto_consulta(cuerpo, leer_productos(conn))
        finally:
            conn.close()
        raise ValueError(f'¿Cuántas unidades de {nombre} necesitas cotizar? No he generado la cotización todavía.')
    filas = []
    for parte in re.split(r'[\n;]+|\s+y\s+(?=(?:(?:un|una|unos|unas)\s+)?\d+\s)', cuerpo):
        parte = re.sub(r'^\s*(?:un|una|unos|unas)\s+(?=\d+\s)', '', parte)
        m = re.fullmatch(r'\s*(\d+)\s+(?:(?:cajas?|frascos?|unidades?|piezas?|paquetes?)\s+(?:de\s+)?)?(.+?)\s*[.,]?\s*', parte, re.I)
        if not m:
            raise ValueError('Indica cantidades y medicamentos. Ejemplo: Cotiza 20 cajas de Loratadina y 10 cajas de Paracetamol.')
        filas.append({'producto': m[2], 'cantidad': m[1]})
    return cotizar(filas, techo_mxn=techo, db_path=db_path)
