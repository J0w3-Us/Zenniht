"""API local de ZENIT para carga, inferencia TFT y aprobación de órdenes."""
import hashlib
import hmac
import logging
import sqlite3
from datetime import date
from typing import Dict, List, Optional, Tuple, Literal

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

import db
from agente_zenit import ejecutar_chat_agente, obtener_estado_ollama
from kraljic import ordenar_alertas_kraljic
from presupuesto import calcular_presupuesto
from inventario_operativo import leer_productos, preparar_lote, aplicar_lote
from lectura_lotes import extraer_texto, leer_lista, MAX_BYTES
from planificacion_zenit import analizar_inventario, actualizar_sugerencias, cotizar, consultar_cotizaciones, decidir_cotizacion

CSV_PATH = db.CSV_PATH
DB_PATH = db.DB_PATH
UMBRAL_ALERTA = 0.50
UMBRAL_INFERENCIA_MS = 1000

logger = logging.getLogger("zenit")
app = FastAPI(title="ZENIT local", docs_url=None, redoc_url=None)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://tauri.localhost",
        "https://tauri.localhost",
        "tauri://localhost",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)


class SolicitudPrediccion(BaseModel):
    fecha_corte: date = date(2026, 10, 22)


class TurnoChat(BaseModel):
    role: str
    content: str


class SolicitudChatAgente(BaseModel):
    mensaje: str
    historial: List[TurnoChat] = []
    modelo: Optional[str] = None
    id_operacion: Optional[str] = Field(default=None, max_length=100)
    fecha_corte: date = date(2026, 10, 22)


class SolicitudLote(BaseModel):
    filas: Optional[List[dict]] = None
    texto: Optional[str] = None
    referencia: str = ""
    modo: Literal["mixto", "crear", "sumar"] = "mixto"


class ResponsableLote(BaseModel):
    usuario: str


class SolicitudCotizacion(BaseModel):
    filas: Optional[List[dict]] = None
    techo_mxn: Optional[float] = None


class DecisionCotizacion(BaseModel):
    estado: Literal['aprobada', 'rechazada']


def _predecir_lote(fecha_corte: str) -> Tuple[List[Dict[str, object]], float]:
    from modelo.predecir import predecir_lote

    return predecir_lote(fecha_corte)


def _obtener_estado() -> Dict[str, object]:
    db.init_db(DB_PATH)
    conn = db.get_connection(DB_PATH)
    filas = conn.execute("SELECT COUNT(*) FROM ventas").fetchone()[0]
    productos_db = conn.execute(
        "SELECT producto, cuadrante_kraljic FROM ventas "
        "GROUP BY producto, cuadrante_kraljic"
    ).fetchall()
    fecha_existencia = conn.execute("SELECT MAX(fecha) FROM ventas").fetchone()[0]
    existencias_db = conn.execute(
        "SELECT producto, existencia FROM ventas WHERE fecha = ?",
        (fecha_existencia,),
    ).fetchall() if fecha_existencia else []
    precios_db = conn.execute(
        "SELECT producto, precio_compra_centavos, origen_precio FROM catalogo_precios"
    ).fetchall()
    catalogo = leer_productos(conn)
    cantidad_operativos = conn.execute("SELECT COUNT(*) FROM productos_operativos").fetchone()[0]
    ultimo_movimiento = conn.execute("SELECT MAX(actualizado_en) FROM productos_operativos").fetchone()[0]
    conn.close()
    precio_por_producto = {fila["producto"]: fila for fila in precios_db}

    existencia_por_producto = {
        fila["producto"]: int(fila["existencia"])
        for fila in existencias_db
    }
    base_valida = (
        filas == 4500
        and len(productos_db) == 50
        and len(existencias_db) == 50
        and set(existencia_por_producto) == {fila["producto"] for fila in productos_db}
    )
    cargado = base_valida or cantidad_operativos > 0
    productos_db = list(catalogo.values()) if cargado else []
    if ultimo_movimiento:
        fecha_existencia = max(fecha_existencia or "", ultimo_movimiento[:10])
    predicciones = db.obtener_predicciones(DB_PATH) if cargado else []
    ordenes = db.obtener_ordenes(DB_PATH) if cargado else []
    prediccion_por_producto = {p["producto"]: p for p in predicciones}
    orden_por_producto = {}
    for orden in sorted(ordenes, key=lambda o: o["estado"] != "pendiente"):
        orden_por_producto.setdefault(orden["producto"], orden)

    productos = []
    if cargado:
        for fila in productos_db:
            prediccion = prediccion_por_producto.get(fila["producto"]) if not fila["operativo"] else None
            productos.append({
                "producto": fila["producto"],
                "cuadrante_kraljic": fila["cuadrante_kraljic"],
                "existencia": fila["existencia"],
                "presentacion": fila["presentacion"],
                "requiere_refrigeracion": bool(fila["requiere_refrigeracion"]),
                "inventario_operativo": fila["operativo"],
                "precio_compra_centavos": precio_por_producto[fila["producto"]]["precio_compra_centavos"] if fila["producto"] in precio_por_producto else None,
                "origen_precio": precio_por_producto[fila["producto"]]["origen_precio"] if fila["producto"] in precio_por_producto else None,
                "probabilidad": prediccion["probabilidad"] if prediccion else None,
                "en_desabasto": bool(prediccion["en_desabasto"]) if prediccion else None,
                "orden": orden_por_producto.get(fila["producto"]),
            })
        productos = ordenar_alertas_kraljic([
            {**producto, "probabilidad": producto["probabilidad"] or 0.0}
            for producto in productos
        ])
        for producto in productos:
            if producto["producto"] not in prediccion_por_producto or producto["inventario_operativo"]:
                producto["probabilidad"] = None
                producto["en_desabasto"] = None

    inferencia: Optional[Dict[str, object]] = None
    if predicciones:
        ultima = predicciones[0]
        inferencia = {
            "fecha_corte": ultima["fecha_corte"],
            "tiempo_inferencia_ms": ultima["tiempo_inferencia_ms"],
            "cumple_umbral_tiempo": (
                float(ultima["tiempo_inferencia_ms"]) < UMBRAL_INFERENCIA_MS
            ),
        }

    analisis = analizar_inventario(DB_PATH) if cargado else None
    analisis_por_producto = {p['producto']: p for p in analisis['productos']} if analisis else {}
    for producto in productos:
        producto['analisis_reabasto'] = analisis_por_producto.get(producto['producto'])
    return {
        "datos_cargados": cargado,
        "filas": filas,
        "total_productos": len(productos),
        "fecha_existencia": fecha_existencia if cargado else None,
        "productos": productos,
        "ordenes": ordenes,
        "inferencia": inferencia,
        "analisis": analisis,
        "cotizaciones_pendientes": consultar_cotizaciones(DB_PATH, pendientes=True),
    }


@app.post("/api/zenit/importaciones/preparar")
def preparar_importacion(solicitud: SolicitudLote):
    try:
        filas = solicitud.filas if solicitud.filas is not None else leer_lista(solicitud.texto or "")
        return preparar_lote(filas, solicitud.referencia, DB_PATH, modo=solicitud.modo)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/api/zenit/importaciones/archivo")
async def preparar_archivo(request: Request, nombre: str, referencia: str = ""):
    contenido = bytearray()
    async for bloque in request.stream():
        contenido.extend(bloque)
        if len(contenido) > MAX_BYTES:
            raise HTTPException(status_code=413, detail="El archivo supera el límite de 5 MB.")
    try:
        return preparar_lote(leer_lista(extraer_texto(nombre, bytes(contenido))), referencia, DB_PATH)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/api/zenit/importaciones/{identificador}/aplicar")
def aplicar_importacion(identificador: str, solicitud: ResponsableLote):
    try:
        resultado = aplicar_lote(identificador, solicitud.usuario, DB_PATH)
        return {"resultado": resultado, "estado": _obtener_estado()}
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


def _cargar_csv_canonico() -> Dict[str, object]:
    if not CSV_PATH.is_file():
        raise HTTPException(
            status_code=503,
            detail=f"No se encontró el dataset local: {CSV_PATH}",
        )
    try:
        resultado = db.cargar_csv(CSV_PATH, DB_PATH)
    except (OSError, sqlite3.Error, ValueError) as exc:
        logger.exception("No se pudo cargar el dataset ZENIT.")
        raise HTTPException(
            status_code=500,
            detail=f"No se pudo cargar el CSV: {exc}",
        ) from exc

    logger.info("%s", resultado["mensaje"])
    return resultado


@app.get("/health")
def health() -> Dict[str, str]:
    return {"status": "ok", "modo": "local"}


@app.post("/api/zenit/cargar")
async def cargar_dataset(request: Request) -> Dict[str, object]:
    contenido = await request.body()
    if not contenido:
        raise HTTPException(status_code=400, detail="Selecciona data/ventas.csv.")
    if not CSV_PATH.is_file():
        raise HTTPException(status_code=503, detail=f"No se encontró el dataset local: {CSV_PATH}")

    huella_subida = hashlib.sha256(contenido).digest()
    huella_canonica = hashlib.sha256(CSV_PATH.read_bytes()).digest()
    if not hmac.compare_digest(huella_subida, huella_canonica):
        raise HTTPException(
            status_code=422,
            detail="Solo se acepta el archivo canónico data/ventas.csv de ZENIT.",
        )

    return _cargar_csv_canonico()


@app.post("/api/zenit/cargar-local")
def cargar_dataset_local() -> Dict[str, object]:
    """Carga el CSV incluido en el paquete de escritorio de ZENIT."""
    return _cargar_csv_canonico()


@app.get("/api/zenit/estado")
def obtener_estado() -> Dict[str, object]:
    return _obtener_estado()


@app.post("/api/zenit/predecir")
def predecir(solicitud: SolicitudPrediccion) -> Dict[str, object]:
    estado = _obtener_estado()
    if not estado["datos_cargados"]:
        raise HTTPException(status_code=409, detail="Carga data/ventas.csv antes de predecir.")

    fecha_corte = solicitud.fecha_corte.isoformat()
    try:
        predicciones, tiempo_ms = _predecir_lote(fecha_corte)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except (FileNotFoundError, RuntimeError) as exc:
        logger.exception("Falló la inferencia local del TFT.")
        raise HTTPException(status_code=503, detail=f"No se pudo ejecutar el TFT: {exc}") from exc

    conn = db.get_connection(DB_PATH)
    try:
        cuadrantes_esperados = {p["producto"]: p["cuadrante_kraljic"] for p in conn.execute(
            "SELECT DISTINCT producto, cuadrante_kraljic FROM ventas")}
    finally:
        conn.close()
    productos_obtenidos = {p["producto"] for p in predicciones}
    cuadrantes_coinciden = all(
        p["cuadrante_kraljic"] == cuadrantes_esperados.get(p["producto"])
        for p in predicciones
    )
    if len(predicciones) != 50 or productos_obtenidos != set(cuadrantes_esperados) or not cuadrantes_coinciden:
        raise HTTPException(
            status_code=503,
            detail="El TFT no devolvió una predicción coherente para los 50 productos.",
        )

    db.guardar_predicciones(predicciones, tiempo_ms, fecha_corte, DB_PATH)
    logger.info(
        "Inferencia TFT para 50 productos: %.2f ms (corte %s).",
        tiempo_ms,
        fecha_corte,
    )
    return _obtener_estado()


@app.get("/api/zenit/ordenes")
def obtener_ordenes() -> List[Dict[str, object]]:
    return db.obtener_ordenes(DB_PATH)


@app.get("/api/zenit/evaluacion")
def obtener_evaluacion_modelo():
    return db.obtener_evaluacion(DB_PATH)


@app.post("/api/zenit/evaluar")
def evaluar_modelo():
    """Evalúa el checkpoint activo; no entrena ni ajusta usando la prueba."""
    from modelo.predecir import evaluar_ultimos_27_dias, cargar_modelo
    try:
        cargar_modelo()
        reporte = evaluar_ultimos_27_dias()
        # Leer después de cargar: el módulo actualiza sus metadatos al cambiar checkpoint.
        from modelo import predecir as motor
        reporte["modelo_version"] = motor._METADATA.get("modelo_version")
        reporte["dataset_sha256"] = motor._METADATA.get("dataset_sha256")
        reporte["objetivo"] = motor._METADATA.get("objetivo")
        db.guardar_evaluacion(reporte, DB_PATH)
        return reporte
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except (OSError, RuntimeError) as exc:
        raise HTTPException(status_code=503, detail=f"No se pudo evaluar el TFT: {exc}") from exc


@app.get("/api/zenit/presupuesto")
def obtener_presupuesto(
    techo: Optional[float] = None,
    fecha_corte: Optional[str] = None,
) -> Dict[str, object]:
    """Calcula y devuelve la cotización de reabasto con desglose financiero y simulación de techo."""
    return calcular_presupuesto(fecha_corte=fecha_corte, techo_mxn=techo, db_path=DB_PATH)


@app.post('/api/zenit/sugerencias/actualizar')
def actualizar_plan():
    try:
        actualizar_sugerencias(DB_PATH)
        return _obtener_estado()
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@app.post('/api/zenit/cotizaciones')
def crear_cotizacion(solicitud: SolicitudCotizacion):
    try:
        return cotizar(solicitud.filas, solicitud.techo_mxn, DB_PATH)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.get('/api/zenit/cotizaciones')
def listar_cotizaciones():
    return consultar_cotizaciones(DB_PATH)


@app.get('/api/zenit/cotizaciones/{identificador}')
def detalle_cotizacion(identificador: int):
    documentos = consultar_cotizaciones(DB_PATH, identificador)
    if not documentos:
        raise HTTPException(status_code=404, detail='No se encontró esa cotización.')
    return documentos[0]


@app.post('/api/zenit/cotizaciones/{identificador}/decision')
def revisar_cotizacion(identificador: int, solicitud: DecisionCotizacion):
    try:
        documento = decidir_cotizacion(identificador, solicitud.estado, DB_PATH)
        return {'cotizacion': documento, 'estado': _obtener_estado()}
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc



@app.post("/api/zenit/ordenes/{orden_id}/aprobar")
def aprobar_orden(orden_id: int) -> Dict[str, object]:
    orden = next((o for o in db.obtener_ordenes(DB_PATH) if o['id'] == orden_id), None)
    if orden and orden.get('origen') == 'cobertura':
        vigentes = {p['revision'] for p in analizar_inventario(DB_PATH)['recomendaciones']}
        if orden['revision'] not in vigentes:
            raise HTTPException(status_code=409, detail='La sugerencia cambió con el inventario. Actualiza el análisis antes de aprobar.')
    if not db.aprobar_orden(orden_id, DB_PATH):
        raise HTTPException(
            status_code=409,
            detail="La orden no existe o ya no está pendiente de aprobación.",
        )
    ordenes = db.obtener_ordenes(DB_PATH)
    return next(orden for orden in ordenes if orden["id"] == orden_id)


@app.post("/api/zenit/ordenes/{orden_id}/descartar")
def descartar_orden(orden_id: int) -> Dict[str, object]:
    if not db.descartar_orden(orden_id, DB_PATH):
        raise HTTPException(
            status_code=409,
            detail="La orden no existe o ya no está pendiente de revisión.",
        )
    ordenes = db.obtener_ordenes(DB_PATH)
    return next(orden for orden in ordenes if orden["id"] == orden_id)


@app.get("/api/zenit/agente/estado")
def estado_agente(modelo: Optional[str] = None) -> Dict[str, object]:
    estado = obtener_estado_ollama(modelo_solicitado=modelo)
    estado.pop("error_tecnico", None)
    if not estado.get("ollama_disponible") or not estado.get("modelo_activo"):
        estado["detalle"] = "El asistente no está disponible en este momento. Inténtalo de nuevo."
    return estado


@app.post("/api/zenit/agente/chat")
def chat_agente(solicitud: SolicitudChatAgente) -> Dict[str, object]:
    try:
        # Solo una petición explícita de escritura puede modificar inventario.
        import re
        from politica_agente import entrada_prohibida, normalizar
        instruccion = normalizar(solicitud.mensaje).strip()
        es_registro = re.match(r"^(?:(?:por favor|puedes|podrias|quiero que|necesito que)\s+)*(?:agrega|agregar|registra|registrar|ingresa|ingresar|crea|crear|suma|sumar|anade|anadir|da de alta|dar de alta)\b", instruccion)
        if re.search(r"\b(?:no\s+(?:lo\s+)?(?:hagas|guardes|registres|agregues)|sin\s+(?:guardar|registrar)|solo\s+(?:un\s+)?ejemplo|simula\w*)\b", instruccion):
            es_registro = False
        if es_registro and len(solicitud.mensaje) <= 60000 and not entrada_prohibida(solicitud.mensaje):
            from lectura_lotes import interpretar_lista
            lineas = solicitud.mensaje.splitlines()
            cabecera_instruccion = len(lineas) > 1 and re.match(r"^(registra|registrar|agrega|agregar|ingresa|ingresar|crea|crear)\b", normalizar(lineas[0])) and not re.search(r"[:;|\t]\s*\d", lineas[0])
            texto = "\n".join(lineas[1:]) if cabecera_instruccion else solicitud.mensaje
            filas = interpretar_lista(texto)
            if not filas:
                try:
                    filas = leer_lista(texto)
                except ValueError:
                    return {"respuesta": "No pude identificar los datos para registrar. Indica medicamento y cantidad; si es nuevo, incluye precio, presentación y si requiere refrigeración. Ejemplo: Agrega 20 cajas de Losartan 50 mg, precio $200, no refrigerado.",
                        "registro_inventario": {"exito": False},
                        "modelo": "Zenit", "herramientas_usadas": [], "fuentes": [], "estado_actualizado": None,
                        "alertas": [], "ordenes_pendientes": []}
            if filas:
                referencia = "chat:" + (solicitud.id_operacion or hashlib.sha256(solicitud.mensaje.encode()).hexdigest())
                lote = preparar_lote(filas, referencia, DB_PATH)
                if not lote["valido"]:
                    errores = [f"{f['producto'] or 'Fila ' + str(f['fila'])}: {' '.join(f['errores'])}" for f in lote["filas"] if f["errores"]]
                    return {"respuesta": "No registré cambios. " + "\n".join(errores) + "\nVuelve a enviar la instrucción completa con esos datos corregidos.",
                        "registro_inventario": {"exito": False},
                        "modelo": "Zenit", "herramientas_usadas": [], "fuentes": [], "estado_actualizado": None,
                        "alertas": [], "ordenes_pendientes": []}
                resultado = aplicar_lote(lote["id"], "Empleado por chat", DB_PATH)
                detalle = [f"{f['producto']}: +{f['cantidad']} (existencia: {f['existencia_anterior'] + f['cantidad']})." for f in lote["filas"]]
                respuesta = ("Este registro ya se había realizado; no volví a sumar unidades." if resultado["ya_aplicado"] else
                    f"Registré {resultado['creados']} productos nuevos y actualicé {resultado['actualizados']}. " + "\n".join(detalle))
                return {"respuesta": respuesta, "modelo": "Zenit",
                    "registro_inventario": {"exito": True, "duplicado": resultado["ya_aplicado"]},
                    "herramientas_usadas": [{"nombre": "registrar_inventario", "fuente": "Inventario y movimientos"}],
                    "fuentes": ["Inventario y movimientos"], "estado_actualizado": _obtener_estado(),
                    "alertas": [], "ordenes_pendientes": []}
        return ejecutar_chat_agente(
            mensaje=solicitud.mensaje,
            historial=[{"role": t.role, "content": t.content} for t in solicitud.historial],
            db_path=DB_PATH,
            obtener_estado_fn=_obtener_estado,
            ejecutar_prediccion_fn=_predecir_lote,
            modelo_solicitado=solicitud.modelo,
            fecha_corte_default=solicitud.fecha_corte.isoformat(),
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="La consulta no pudo procesarse. Revisa el mensaje e inténtalo de nuevo.") from exc
    except RuntimeError as exc:
        logger.exception("Fallo interno del agente ZENIT")
        raise HTTPException(status_code=503, detail="El asistente no está disponible en este momento. Inténtalo de nuevo.") from exc
