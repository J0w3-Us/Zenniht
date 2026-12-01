"""Consultas operativas tipadas: intención explícita, sin SQL generado por IA."""
import re
from datetime import date, timedelta

import db
from politica_agente import normalizar


def planificar_consulta(texto, catalogo):
    """Resuelve peticiones claras de historial y ordenación antes del LLM."""
    limpio = normalizar(texto)
    dias_match = re.search(r"\b(\d+)\s+dias?", limpio)
    dias = min(90, max(1, int(dias_match[1]))) if dias_match else 14
    def llamada(nombre, argumentos=None):
        return [{'function': {'name': nombre, 'arguments': argumentos or {}}}]
    if re.search(r'\b(cotizaciones|cotizacion)\b', limpio) and re.search(r'\b(historial|guardadas?|anteriores|lista|ultimas?)\b', limpio):
        return llamada('consultar_cotizaciones')
    if re.search(r'\b(cotiza\w*|presupuesto\w*)\b', limpio):
        return llamada('cotizar_productos', {'consulta': texto})
    if re.search(r'\b(movimientos?|entradas?)\b', limpio) and re.search(r'\b(historial|consulta|muestra\w*|ver|ultim\w*|lista)\b', limpio):
        candidatos = [p for p in catalogo if normalizar(p) in limpio]
        if not candidatos:
            candidatos = [p for p in catalogo if re.search(r'\b' + re.escape(normalizar(p).split()[0]) + r'\b', limpio)]
        if len(candidatos) == 1:
            return llamada('consultar_movimientos_inventario', {'producto': candidatos[0]})
        termino = re.search(r'(?:entradas?|movimientos?)(?:\s+de\s+inventario)?\s+de\s+(.+?)[?.!]*$', limpio)
        return llamada('consultar_movimientos_inventario', {'producto': termino[1]} if termino else {})
    if re.search(r'\b(pendientes?|aprobadas?)\b', limpio) and re.search(r'\b(sugerencias?|ordenes?)\b', limpio):
        return llamada('consultar_sugerencias_pendientes')
    if not re.search(r'\b(tft|predic\w*|pronostic\w*)\b', limpio) and re.search(r'\b(cobertura|reabast\w*|sugerencias?|agot\w*|acab\w*|terminar\w*|comprar|riesgos?|desabasto)\b', limpio):
        candidatos = [p for p in catalogo if normalizar(p) in limpio]
        if not candidatos:
            candidatos = [p for p in catalogo if re.search(r'\b' + re.escape(normalizar(p).split()[0]) + r'\b', limpio)]
        return llamada('analizar_reabasto', {'producto': candidatos[0]} if len(candidatos) == 1 else {})
    if re.search(r"\b(historial|historico|historica|evolucion)\b", limpio):
        argumentos = {"dias": 90 if re.search(r"\b(completo|completa|todo|todos)\b", limpio) and not dias_match else dias}
        candidatos = [p for p in catalogo if normalizar(p) in limpio]
        if not candidatos:
            candidatos = [p for p in catalogo if re.search(r"\b" + re.escape(normalizar(p).split()[0]) + r"\b", limpio)]
        if len(candidatos) == 1:
            argumentos["producto"] = candidatos[0]
        elif candidatos:
            argumentos["producto"] = normalizar(candidatos[0]).split()[0]
        else:
            especifico = re.search(r"historial(?:\s+de\s+ventas)?\s+de\s+(.+?)(?:\s+(?:en|durante|los|ultimos|desde)\b|$)", limpio)
            if especifico and not re.search(r"\b(inventario|farmacia|productos|ventas|todos|los|las)\b", especifico[1]):
                argumentos["producto"] = especifico[1].strip()
        fechas = re.findall(r"\b\d{4}-\d{2}-\d{2}\b", limpio)
        if len(fechas) == 2:
            argumentos.update(fecha_inicio=fechas[0], fecha_fin=fechas[1])
        elif len(fechas) == 1:
            argumentos["fecha_inicio" if re.search(r"\bdesde\b", limpio) else "fecha_fin"] = fechas[0]
        return [{"function": {"name": "consultar_historial_ventas", "arguments": argumentos}}]

    mayor = re.search(r"\b(mayor(?:es)?|mas|abundantes|top)\b", limpio)
    menor = re.search(r"\b(menor(?:es)?|menos)\b", limpio)
    ventas = re.search(r"\b(vendid\w*|ventas?)\b", limpio)
    cantidad = re.search(r"\b(cantidad|cantidades|existencias?|stock|unidades|tenemos|disponibles|inventario)\b", limpio)
    if (mayor or menor) and (cantidad or ventas):
        orden = ("ventas_asc" if menor else "ventas_desc") if ventas else ("existencia_asc" if menor else "existencia_desc")
        limite = re.search(r"\b(?:top|los|las|primeros|primeras)\s+(\d+)\b", limpio)
        argumentos = {"ordenar_por": orden, "limite": min(500, max(1, int(limite[1]))) if limite else (min(500, len(catalogo)) if re.search(r"\b(todos|todas)\b", limpio) else 10)}
        for patron, cuadrante in [(r"estrategic", "Estratégico"), (r"apalancamiento", "Apalancamiento"),
                                  (r"cuello de botella", "Cuello de botella"), (r"no critic", "No crítico")]:
            if re.search(patron, limpio):
                argumentos["cuadrante"] = cuadrante
        if re.search(r"refrigerad|cadena de frio", limpio):
            argumentos["requiere_refrigeracion"] = True
        if ventas:
            argumentos["dias"] = dias if dias_match else 90
        return [{"function": {"name": "listar_productos_por_filtro", "arguments": argumentos}}]

    pide_listado = re.search(
        r"\b(listado|lista|listar|catalogo|cuales\s+son|que\s+(?:medicamentos?|medicinas?|productos?|insumos?)\s+(?:hay|tenemos|existen|estan)|todos\s+los\s+(?:medicamentos?|medicinas?|productos?|insumos?))\b",
        limpio,
    )
    no_es_alerta_ni_presupuesto = not re.search(
        r"\b(desabasto|riesgos?|alertas?|agot\w*|acabar\w*|cotiz\w*|presupuest\w*|sugerencias?|pendientes?|predic\w*|pronostic\w*)\b",
        limpio,
    )
    if pide_listado and no_es_alerta_ni_presupuesto:
        argumentos = {"ordenar_por": "producto", "limite": min(500, len(catalogo)) or 50}
        for patron, cuadrante in [
            (r"estrategic", "Estratégico"),
            (r"apalancamiento", "Apalancamiento"),
            (r"cuello de botella", "Cuello de botella"),
            (r"no critic", "No crítico"),
        ]:
            if re.search(patron, limpio):
                argumentos["cuadrante"] = cuadrante
        if re.search(r"refrigerad|cadena de frio", limpio):
            argumentos["requiere_refrigeracion"] = True
        return [{"function": {"name": "listar_productos_por_filtro", "arguments": argumentos}}]

    pide_datos_generales = re.search(
        r"\b(datos\s+de\s+la\s+base\s+de\s+datos|resumen\s+(?:de\s+la\s+base\s+de\s+datos|del\s+inventario|general)|que\s+(?:datos|informacion)\s+hay\s+en\s+la\s+base\s+de\s+datos)\b",
        limpio,
    )
    if pide_datos_generales and no_es_alerta_ni_presupuesto:
        return [{"function": {"name": "consultar_resumen_inventario", "arguments": {}}}]

    if re.search(r'\b(precio|cuesta|detalle|existencia\w*|refrigeracion|quedan|tenemos)\b', limpio):
        candidatos = [p for p in catalogo if normalizar(p) in limpio]
        if not candidatos:
            candidatos = [p for p in catalogo if re.search(r'\b' + re.escape(normalizar(p).split()[0]) + r'\b', limpio)]
        if len(candidatos) == 1:
            return llamada('consultar_producto', {'nombre': candidatos[0]})

    return None


def consultar_historial(db_path, producto="", dias=14, fecha_inicio=None, fecha_fin=None):
    dias = max(1, min(90, int(dias)))
    conn = db.get_connection(db_path)
    try:
        from inventario_operativo import leer_productos
        nombres = list(leer_productos(conn))
        elegido = None
        if producto:
            coincidencias = [p for p in nombres if normalizar(producto) == normalizar(p)]
            coincidencias = coincidencias or [p for p in nombres if normalizar(producto) in normalizar(p)]
            if len(coincidencias) != 1:
                return {"coincidencias_multiples": coincidencias, "producto_no_encontrado": not coincidencias}
            elegido = coincidencias[0]
        ultimo = conn.execute("SELECT MAX(fecha) FROM ventas WHERE (? IS NULL OR producto = ?)", (elegido, elegido)).fetchone()[0]
        if not ultimo:
            return {"producto": elegido, "historial": [], "dias": 0, "total_vendido": 0}
        fin = date.fromisoformat(fecha_fin or ultimo)
        inicio = date.fromisoformat(fecha_inicio) if fecha_inicio else fin - timedelta(days=dias - 1)
        if inicio > fin or (fin - inicio).days >= 90:
            raise ValueError("La ventana de historial debe tener entre 1 y 90 días.")
        filas = conn.execute("""
            SELECT fecha, SUM(unidades_vendidas) AS unidades_vendidas, SUM(existencia) AS existencia
            FROM ventas WHERE fecha BETWEEN ? AND ? AND (? IS NULL OR producto = ?)
            GROUP BY fecha ORDER BY fecha
        """, (inicio.isoformat(), fin.isoformat(), elegido, elegido)).fetchall()
        registros = [dict(f) for f in filas]
        return {"producto": elegido, "agregado": elegido is None, "dias": len(registros), "historial": registros,
            "fecha_inicio": registros[0]["fecha"] if registros else None,
            "fecha_fin": registros[-1]["fecha"] if registros else None,
            "total_vendido": sum(f["unidades_vendidas"] for f in registros)}
    finally:
        conn.close()


def ventas_por_producto(db_path, dias=90):
    conn = db.get_connection(db_path)
    try:
        fin = conn.execute("SELECT MAX(fecha) FROM ventas").fetchone()[0]
        if not fin:
            return {}, None, None
        inicio = (date.fromisoformat(fin) - timedelta(days=max(1, min(90, int(dias))) - 1)).isoformat()
        filas = conn.execute("SELECT producto, SUM(unidades_vendidas) AS total FROM ventas WHERE fecha BETWEEN ? AND ? GROUP BY producto", (inicio, fin)).fetchall()
        return {f["producto"]: int(f["total"]) for f in filas}, inicio, fin
    finally:
        conn.close()
