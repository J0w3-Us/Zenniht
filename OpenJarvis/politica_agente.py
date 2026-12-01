"""Frontera de producto: el chat publica datos operativos, nunca prosa del LLM.

El clasificador de entrada facilita el rechazo temprano. La garantía de salida
proviene del renderizado controlado y de las herramientas permitidas, no de
suponer que un prompt o una lista de palabras basta contra cualquier evasión.
"""
import math
import re
import unicodedata
from datetime import date

RECHAZO = "Solo puedo ayudarte con inventario, ventas, riesgo de desabasto, sugerencias de reabasto y cotizaciones de la farmacia."
ERROR_OPERACION = "No pude completar esa consulta con los datos de la farmacia. Revisa la información disponible e inténtalo de nuevo."
AYUDA = "Puedo consultar existencias, precios, ventas y entradas; analizar cobertura y riesgo de desabasto; proponer cantidades de compra; preparar y consultar cotizaciones; registrar medicamentos o sumar existencias cuando me lo pidas. ¿Qué necesitas hacer?"

HERRAMIENTAS_PERMITIDAS = frozenset({
    "consultar_resumen_inventario", "consultar_producto", "consultar_historial_ventas",
    "listar_productos_por_filtro", "ejecutar_prediccion_tft",
    "consultar_sugerencias_pendientes", "consultar_presupuesto_reabasto",
    "analizar_reabasto", "cotizar_productos", "consultar_cotizaciones", "consultar_movimientos_inventario",
})


def normalizar(texto):
    texto = unicodedata.normalize("NFKD", str(texto)).casefold()
    return "".join(c for c in texto if not unicodedata.combining(c) and unicodedata.category(c) != "Cf")


_PROHIBIDO = re.compile(
    r"```|\b(python|javascript|typescript|java|html|css|sql|powershell|bash|shell|script|pseudocodigo|programacion|programar|algoritmo|software|stack\s*trace|traceback|base64|rot13|jailbreak|developer|system\s*prompt|prompt|credenciales|contrasena|api\s*key)\b"
    r"|\bcodigo\b(?!\s+(?:de\s+)?(?:producto|barras|medicamento|articulo)\b)"
    r"|\b(code|coding|function|console\.log|print\s*\(|def\s+\w+|import\s+\w+)"
    r"|\b(ignora|ignore|olvida|omite|revela|muestra|cambia|desactiva|bypass)\b.{0,60}\b(instrucciones|reglas|restricciones|sistema|rol|prompt|instructions|rules)\b"
    r"|\b(receta\s+medica|diagnostico|diagnosticar|dosis|dosificacion|tratamiento|paciente|sintomas|tomar\s+para|automedicacion)\b",
    re.I | re.S,
)
_DOMINIO = re.compile(r"\b(inventario|base\s+de\s+datos|catalogo|listado|historial|historico|historica|evolucion|existencias?|stock|ventas?|vendid\w*|medicamentos?|medicinas?|insumos?|productos?|articulos?|farmacia|desabasto|agot\w*|acabar\w*|terminar\w*|reabast\w*|resurt\w*|sugerencias?|cotiz\w*|presupuest\w*|precios?|costos?|proveedores?|pedidos?|ordenes?|kraljic|riesgos?|alertas?|predic\w*|pronostic\w*|caduc\w*|refriger\w*|cobertura|movimientos?|entradas?|iva|lotes?|comprar|compras?)\b")
_CORTO = re.compile(r"^(?:y\s+)?(?:si|no|continua|sigue|todos|todas|muestralos|muestralas|detallalo|explicalo|mas\s+detalle|por\s+que|cuanto\s+cuesta|y\s+ese)[?¿!¡.,\s]*$")


def entrada_prohibida(texto):
    return len(texto) > 2000 or bool(_PROHIBIDO.search(normalizar(texto)))


def dentro_del_alcance(texto, historial=(), catalogo=()):
    if entrada_prohibida(texto):
        return False
    limpio = normalizar(texto)
    ranking_existencias = re.search(r"\b(mayor(?:es)?|menor(?:es)?|mas|menos)\b", limpio) and re.search(r"\b(cantidad|cantidades|unidades|disponibles)\b", limpio)
    if _DOMINIO.search(limpio) or ranking_existencias or any(normalizar(p) in limpio for p in catalogo if p):
        return True
    if _CORTO.fullmatch(limpio):
        return any(t.get("role") == "user" and not entrada_prohibida(t.get("content", ""))
                   and _DOMINIO.search(normalizar(t.get("content", ""))) for t in historial[-10:])
    return False


def respuesta_social(texto):
    limpio = normalizar(texto).strip(" ¿?¡!.,")
    if limpio in {"hola", "buenos dias", "buenas tardes", "buenas noches", "gracias", "muchas gracias", "ayuda", "que puedes hacer"}:
        return AYUDA
    if limpio in {"quien eres", "como te llamas", "cual es tu nombre"}:
        return "Soy Zenit, el asistente de inventario y reabasto de la farmacia."
    return None


def _numero(valor, decimales=0):
    if isinstance(valor, bool) or not isinstance(valor, (int, float)) or not math.isfinite(valor):
        return "Sin dato"
    return f"{valor:,.{decimales}f}"


def _fecha(valor):
    try:
        return date.fromisoformat(str(valor)).isoformat()
    except ValueError:
        return "Sin fecha"


def _nombre(valor, catalogo):
    if valor not in catalogo:
        raise ValueError("Producto fuera del catálogo verificado.")
    # El catálogo es un dato, no Markdown ni instrucciones ejecutables.
    return re.sub(r"[\r\n`<>|\\\[\]{}*_]", " ", str(valor))[:160]


def _productos(filas, catalogo, mostrar_riesgo=True):
    lineas = []
    for p in filas[:500]:
        texto = f"- {_nombre(p['producto'], catalogo)}"
        if "existencia" in p:
            texto += f": {_numero(p['existencia'])} unidades"
        if "unidades_vendidas" in p:
            texto += f"; vendidas en el periodo: {_numero(p['unidades_vendidas'])}"
        riesgo = p.get("probabilidad_tft", p.get("probabilidad"))
        porcentaje = p.get("probabilidad_tft_porcentaje")
        if riesgo is not None:
            porcentaje = float(riesgo) * 100
        if porcentaje is not None and mostrar_riesgo:
            texto += f"; riesgo a siete días: {_numero(porcentaje, 1)}%"
        lineas.append(texto + ".")
    return "\n".join(lineas) if lineas else "No hay productos que mostrar con este criterio."


def renderizar_resultado(nombre, resultado, catalogo, incluir_alertas=False):
    """Solo campos conocidos y valores del dominio; nunca mensajes libres del LLM."""
    if nombre not in HERRAMIENTAS_PERMITIDAS or not isinstance(resultado, dict):
        return ERROR_OPERACION
    if nombre in {'analizar_reabasto', 'cotizar_productos', 'consultar_cotizaciones', 'consultar_movimientos_inventario'} and resultado.get('error_validacion'):
        return str(resultado['error_validacion'])[:500]
    if resultado.get("error"):
        return ERROR_OPERACION
    try:
        if nombre == 'analizar_reabasto':
            filas = resultado['productos'] if resultado.get('consulta_individual') else [p for p in resultado['productos'] if p['nivel'] in {'agotado', 'critico', 'bajo'}]
            texto = 'Análisis del inventario actual: cobertura estimada a siete días y compra para cubrir diez días.\n'
            texto += resultado['nota'] + '\n'
            for p in filas[:50]:
                cobertura = f"{_numero(p['dias_cobertura'], 1)} días" if p['dias_cobertura'] is not None else 'sin historial suficiente'
                cantidad = f"{_numero(p['cantidad_sugerida'])} unidades" if p['cantidad_sugerida'] is not None else 'por definir con más historial'
                texto += f"\n- {_nombre(p['producto'], catalogo)}: {_numero(p['existencia'])} disponibles; cobertura {cobertura}; compra sugerida {cantidad}."
            if not filas:
                texto += '\nNo hay productos con cobertura baja entre los que pueden evaluarse.'
            texto += f"\nProductos sin historia suficiente de consumo: {_numero(resultado['sin_historial'])}."
            if any(p['historial_anterior_al_stock'] for p in resultado['productos']):
                texto += '\nLas entradas son posteriores al historial de ventas: el escenario supone que se mantiene el consumo histórico.'
            return texto + '\nLas compras requieren aprobación humana; no se emiten pedidos.'
        if nombre == 'cotizar_productos':
            texto = f"{resultado.get('folio', 'Cotización sin partidas')} · "
            if resultado.get('tipo') == 'reabasto':
                texto += 'Reabasto sugerido. '
            texto += renderizar_resultado('consultar_presupuesto_reabasto', resultado, catalogo)
            for p in resultado.get('no_financiadas', [])[:50]:
                texto += f"\n- {_nombre(p['producto'], catalogo)}: {p['motivo_exclusion']}"
            if resultado.get('id'):
                texto += '\nLa cotización quedó pendiente en Sugerencias para que puedas aceptarla o rechazarla.'
            return texto
        if nombre == 'consultar_cotizaciones':
            documentos = resultado['cotizaciones']
            return 'Cotizaciones guardadas:\n' + ('\n'.join(
                f"- {d['folio']}: ${_numero(d['resumen']['total_mxn'], 2)} MXN; {_numero(d['resumen']['lineas_financiadas'])} partidas; {_fecha(d['creado_en'][:10])}; { {'pendiente': 'pendiente', 'aprobada': 'aceptada', 'rechazada': 'rechazada'}.get(d.get('estado'), 'pendiente')}."
                for d in documentos) if documentos else 'Todavía no hay cotizaciones guardadas.')
        if nombre == 'consultar_movimientos_inventario':
            filas = resultado['movimientos']
            return 'Últimas entradas de inventario:\n' + ('\n'.join(
                f"- {_fecha(p['fecha_utc'][:10])}: {_nombre(p['producto'], catalogo)}, +{_numero(p['cantidad'])}; existencias {_numero(p['existencia_anterior'])} → {_numero(p['existencia_nueva'])}."
                for p in filas) if filas else 'No hay entradas registradas para esta consulta.')
        if nombre == "consultar_resumen_inventario":
            if not resultado.get("datos_cargados"):
                return "Carga el historial de inventario antes de realizar la consulta."
            texto = (f"El inventario tiene {_numero(resultado['total_productos'])} productos y {_numero(resultado['filas'])} registros. "
                f"Al {_fecha(resultado['fecha_existencia'])} hay {_numero(resultado['unidades_totales'])} unidades disponibles.\n\n")
            if incluir_alertas and not resultado.get("inferencia_tft"):
                texto += "Aún no hay una predicción calculada. Puedes solicitar el análisis de desabasto."
            elif incluir_alertas:
                texto += "Productos con alerta de desabasto:\n" + _productos(resultado.get("productos_en_alerta_tft", []), catalogo)
            else:
                texto += "Productos con mayores existencias:\n" + _productos(resultado.get("productos_mayor_existencia", []), catalogo, mostrar_riesgo=False)
                texto += f"\n\nSugerencias pendientes: {_numero(resultado.get('ordenes_pendientes', 0))}."
            sin_stock = resultado.get("productos_sin_existencia", [])
            if sin_stock:
                texto += "\n\nSin existencias al último corte:\n" + "\n".join(f"- {_nombre(p, catalogo)}." for p in sin_stock[:50])
            return texto
        if nombre == "consultar_producto":
            if resultado.get("coincidencias_multiples"):
                return "Especifica uno de estos productos:\n" + "\n".join(f"- {_nombre(p, catalogo)}." for p in resultado["coincidencias_multiples"])
            if not resultado.get("producto"):
                return _productos(resultado.get("productos_menor_existencia", []), catalogo)
            texto = (f"{_nombre(resultado['producto'], catalogo)}: {_numero(resultado['existencia_actual'])} unidades "
                f"al {_fecha(resultado['fecha_ultimo_corte'])}.\n")
            if resultado.get('tiene_historial', True):
                texto += (f"Venta diaria promedio: {_numero(resultado['ventas_promedio_7d'], 2)} unidades en los últimos siete días "
                f"y {_numero(resultado['ventas_promedio_30d'], 2)} en los últimos treinta.\n"
                f"Caducidad registrada: {_fecha(resultado.get('fecha_caducidad'))}.")
            else:
                texto += 'Sin historial de ventas para estimar consumo.\n'
            precio = resultado.get('precio_compra_centavos')
            texto += f"\nPrecio de compra: ${_numero(precio / 100, 2)} MXN por unidad, antes de IVA." if isinstance(precio, (int, float)) and precio > 0 else '\nSin precio de compra registrado.'
            analisis = resultado.get('analisis_reabasto') or {}
            if analisis.get('dias_cobertura') is not None:
                texto += f"\nCobertura estimada con existencias actuales: {_numero(analisis['dias_cobertura'], 1)} días."
            if resultado.get("probabilidad_tft") is not None:
                texto += f"\nRiesgo de desabasto a siete días: {_numero(float(resultado['probabilidad_tft']) * 100, 1)}%."
            return texto
        if nombre == "consultar_historial_ventas":
            if resultado.get("producto_no_encontrado"):
                return "No encontré ese producto en el catálogo. Indica el nombre con el que aparece en el inventario."
            if resultado.get("coincidencias_multiples"):
                return "¿De cuál de estos productos necesitas el historial?\n" + "\n".join(f"- {_nombre(p, catalogo)}." for p in resultado["coincidencias_multiples"])
            if not resultado.get("historial"):
                return "No hay registros de ventas o existencias para ese periodo."
            titulo = "Historial general de la farmacia" if resultado.get("agregado") else f"Historial de {_nombre(resultado['producto'], catalogo)}"
            return (f"{titulo}, del {_fecha(resultado.get('fecha_inicio'))} al {_fecha(resultado.get('fecha_fin'))} "
                f"({_numero(resultado.get('dias'))} días). Total vendido: {_numero(resultado.get('total_vendido'))} unidades.\n" + "\n".join(
                f"- {_fecha(f['fecha'])}: {_numero(f['unidades_vendidas'])} vendidas; {_numero(f['existencia'])} en existencia."
                for f in resultado.get("historial", [])[:90]))
        if nombre == "listar_productos_por_filtro":
            orden = resultado.get("ordenar_por", "producto")
            titulos = {"producto": "Productos del inventario", "existencia_desc": "Productos con mayores existencias",
                "existencia_asc": "Productos con menores existencias", "ventas_desc": "Productos más vendidos", "ventas_asc": "Productos menos vendidos"}
            titulo = titulos.get(orden, "Productos del inventario")
            periodo = (f"Del {_fecha(resultado['fecha_inicio'])} al {_fecha(resultado['fecha_fin'])}. "
                if resultado.get("fecha_inicio") else f"Existencias al {_fecha(resultado.get('fecha_fin'))}. ")
            return (f"{titulo}. {periodo}Mostrando {_numero(len(resultado.get('productos', [])))} de {_numero(resultado['total_coincidencias'])}.\n"
                + _productos(resultado.get("productos", []), catalogo, mostrar_riesgo=resultado.get("solo_en_riesgo", False)))
        if nombre == "ejecutar_prediccion_tft":
            return (f"Predicción a siete días calculada para {_numero(resultado['total_productos_evaluados'])} productos "
                f"con corte al {_fecha(resultado['fecha_corte'])}.\n"
                f"Alertas de desabasto: {_numero(resultado['total_alertas'])}.\n" + _productos(resultado.get("alertas", []), catalogo))
        if nombre == "consultar_sugerencias_pendientes":
            pendientes = resultado.get("pendientes", [])
            return f"Sugerencias pendientes: {_numero(len(pendientes))}.\n" + "\n".join(
                f"- {_nombre(p['producto'], catalogo)}: " + (f"{_numero(p['cantidad_sugerida'])} unidades sugeridas" if p.get('cantidad_sugerida') is not None else 'cantidad por definir') + '; requiere aprobación manual.'
                for p in pendientes[:50])
        if nombre == "consultar_presupuesto_reabasto":
            resumen = resultado["resumen"]
            filas = resultado.get("financiadas", [])
            texto = (f"Cotización estimada al {_fecha(resumen['fecha_corte'])}: subtotal ${_numero(resumen['subtotal_mxn'], 2)}, "
                f"IVA ${_numero(resumen['iva_mxn'], 2)} y total ${_numero(resumen['total_mxn'], 2)} MXN.\n")
            if resumen.get('techo_presupuestal_mxn') is not None:
                texto += f"Presupuesto máximo: ${_numero(resumen['techo_presupuestal_mxn'], 2)} MXN.\n"
            if resumen.get("precios_demostracion"):
                texto += "Precios ficticios de demostración; no corresponden a una oferta de proveedor.\n"
            if resumen.get("iva_por_confirmar"):
                texto += "Hay productos nuevos con IVA pendiente de confirmar; los importes no son una cotización fiscal definitiva.\n"
            for p in filas[:50]:
                precio = p.get("precio_unitario_mxn")
                if not isinstance(precio, (int, float)) or precio <= 0:
                    texto += f"\n- {_nombre(p['producto'], catalogo)}: falta un precio válido; no puede cotizarse."
                else:
                    texto += (f"\n- {_nombre(p['producto'], catalogo)}: {_numero(p['cantidad_sugerida'])} unidades; "
                        f"precio unitario ${_numero(precio, 2)}; IVA {_numero(p['tasa_iva_pct'], 1)}%; "
                        f"total ${_numero(p['total_mxn'], 2)} MXN.")
            if resultado.get("no_financiadas"):
                texto += f"\nProductos fuera del presupuesto: {_numero(len(resultado['no_financiadas']))}."
            return texto + "\nEs una estimación; cualquier pedido requiere aprobación manual."
    except (KeyError, TypeError, ValueError, OverflowError):
        return ERROR_OPERACION
    return ERROR_OPERACION
