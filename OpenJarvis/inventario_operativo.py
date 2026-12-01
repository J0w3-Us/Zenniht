"""Catálogo operativo y entradas por lote; nunca modifica ventas ni el CSV TFT."""
import hashlib
import json
import re
import uuid
from datetime import datetime, timezone, timedelta
from decimal import Decimal, InvalidOperation

import db
from politica_agente import normalizar


def clave(nombre):
    texto = re.sub(r"(?<=\d)(?=[a-z])|(?<=[a-z])(?=\d)", " ", normalizar(nombre))
    return " ".join(re.findall(r"\w+", texto))


def ahora():
    return datetime.now(timezone.utc).isoformat()


def leer_productos(conn):
    """Último corte histórico, complementado por el catálogo operativo."""
    filas = conn.execute("""SELECT producto, existencia, requiere_refrigeracion, cuadrante_kraljic
        FROM ventas WHERE fecha = (SELECT MAX(fecha) FROM ventas)""").fetchall()
    productos = {f["producto"]: {**dict(f), "presentacion": "", "operativo": False} for f in filas}
    for fila in conn.execute("SELECT * FROM productos_operativos"):
        productos[fila["producto"]] = {**dict(fila), "operativo": True}
    precios = {f["producto"]: dict(f) for f in conn.execute("SELECT * FROM catalogo_precios")}
    for nombre, producto in productos.items():
        producto.update(precio_compra_centavos=precios.get(nombre, {}).get("precio_compra_centavos"),
            origen_precio=precios.get(nombre, {}).get("origen_precio"))
    return productos


def precio_centavos(valor):
    if valor is None or str(valor).strip() == "":
        return None
    texto = str(valor).strip().replace("$", "").replace("MXN", "").replace(" ", "")
    if "," in texto and "." not in texto:
        texto = texto.replace(",", ".")
    elif "," in texto:
        texto = texto.replace(",", "")
    try:
        numero = Decimal(texto)
        if not numero.is_finite() or numero <= 0 or numero > 10000000 or numero * 100 != (numero * 100).to_integral_value():
            raise ValueError()
        return int(numero * 100)
    except (InvalidOperation, ValueError):
        raise ValueError("Precio inválido: usa un importe positivo en MXN con hasta dos decimales.")


def validar_filas(filas, productos):
    if not isinstance(filas, list) or not 1 <= len(filas) <= 200:
        raise ValueError("El lote debe contener entre 1 y 200 productos.")
    resultado, vistos = [], set()
    for i, original in enumerate(filas, 1):
        fila = {k: str(original.get(k, "") if original.get(k) is not None else "").strip()
            for k in ("producto", "cantidad", "precio", "presentacion", "refrigeracion")}
        errores = []
        nombre = fila["producto"]
        if not 2 <= len(nombre) <= 140 or not re.fullmatch(r"[\w\s.,%()+/\-]+", nombre, flags=re.UNICODE):
            errores.append("Indica un nombre de producto válido.")
        if re.search(r"\b(drop|select|insert|delete|script|prompt|ignore|ignora|instrucciones)\b", normalizar(nombre)):
            errores.append("El nombre no puede contener instrucciones.")
        coincidencias = [p for p in productos if clave(p) == clave(nombre)]
        if not coincidencias and nombre:
            coincidencias = [p for p in productos if clave(p).startswith(clave(nombre) + " ")]
        if len(coincidencias) > 1:
            errores.append("Nombre ambiguo. Usa la presentación y el nombre exacto del inventario.")
        existente = productos.get(coincidencias[0]) if len(coincidencias) == 1 else None
        nombre_final = existente["producto"] if existente else nombre
        if clave(nombre_final) in vistos:
            errores.append("Producto repetido en el lote. Agrupa sus cantidades en una fila.")
        vistos.add(clave(nombre_final))
        cantidad = int(fila["cantidad"]) if re.fullmatch(r"\d{1,7}", fila["cantidad"]) else 0
        if not 1 <= cantidad <= 1000000:
            errores.append("Cantidad: debe ser un entero entre 1 y 1,000,000.")
        try:
            precio = precio_centavos(fila["precio"])
        except ValueError as exc:
            errores.append(str(exc)); precio = None
        if not existente and precio is None:
            errores.append("El producto nuevo necesita precio de compra.")
        presentacion = fila["presentacion"] or (existente or {}).get("presentacion", "")
        if not existente and not presentacion:
            errores.append("Indica la presentación del producto nuevo (caja, frasco, unidad…).")
        if len(presentacion) > 80 or re.search(r"[<>`\r\n]", presentacion):
            errores.append("Presentación inválida.")
        if existente and existente.get("presentacion") and fila["presentacion"] and clave(presentacion) != clave(existente["presentacion"]):
            errores.append("La presentación difiere de la registrada. No se convierten cajas a tabletas automáticamente.")
        frio = normalizar(fila["refrigeracion"])
        if frio in {"si", "true", "1", "refrigerado"}:
            refrigeracion = True
        elif frio in {"no", "false", "0", "ambiente"}:
            refrigeracion = False
        elif not frio and existente:
            refrigeracion = bool(existente["requiere_refrigeracion"])
        else:
            refrigeracion = None
            errores.append("Indica si requiere refrigeración: sí o no.")
        resultado.append({**fila, "fila": i, "producto": nombre_final, "cantidad": cantidad,
            "precio_compra_centavos": precio, "presentacion": presentacion or "unidad",
            "requiere_refrigeracion": refrigeracion, "accion": "sumar" if existente else "crear",
            "existencia_anterior": (existente or {}).get("existencia", 0),
            "precio_anterior": (existente or {}).get("precio_compra_centavos"),
            "cuadrante_kraljic": (existente or {}).get("cuadrante_kraljic", "Sin clasificar"), "errores": errores})
    return resultado


def preparar_lote(filas, referencia="", db_path=None, modo="mixto"):
    if modo not in {"mixto", "crear", "sumar"}:
        raise ValueError("Modo de registro inválido.")
    db.init_db(db_path)
    referencia = referencia.strip()
    if len(referencia) > 160:
        raise ValueError("La referencia es demasiado larga.")
    conn = db.get_connection(db_path)
    try:
        if modo == "sumar" and isinstance(filas, list):
            # Una entrada de existencias no modifica precio ni atributos del catálogo.
            filas = [{**f, "precio": "", "presentacion": "", "refrigeracion": ""} for f in filas]
        validadas = validar_filas(filas, leer_productos(conn))
        for fila in validadas:
            if modo == "sumar" and fila["accion"] != "sumar":
                fila["errores"].append("Selecciona un medicamento existente del inventario. Este formulario no crea productos.")
            elif modo == "crear" and fila["accion"] != "crear":
                fila["errores"].append("Este medicamento ya existe. Usa Sumar existencias y selecciónalo del catálogo.")
        identidad = [{"producto": clave(f["producto"]), "cantidad": f["cantidad"],
            "precio": f["precio_compra_centavos"], "presentacion": clave(f["presentacion"]),
            "refrigeracion": f["requiere_refrigeracion"], "errores": f["errores"]} for f in validadas]
        identidad.sort(key=lambda f: f["producto"])
        huella = hashlib.sha256(json.dumps({"filas": identidad, "referencia": referencia, "modo": modo}, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
        previo = conn.execute("SELECT * FROM importaciones_inventario WHERE huella = ? AND estado = 'aplicado'", (huella,)).fetchone()
        if previo:
            return {"id": previo["id"], "referencia": previo["referencia"], "filas": json.loads(previo["filas_json"]), "aplicado": True,
                "valido": True, "resultado": json.loads(previo["resultado_json"])}
        identificador = str(uuid.uuid4())
        with conn:
            # Una nueva revisión reemplaza solo el borrador, nunca una entrada aplicada.
            conn.execute("DELETE FROM importaciones_inventario WHERE huella = ? AND estado = 'borrador'", (huella,))
            conn.execute("INSERT INTO importaciones_inventario (id, huella, referencia, filas_json, creado_en) VALUES (?, ?, ?, ?, ?)",
                (identificador, huella, referencia, json.dumps(validadas, ensure_ascii=False), ahora()))
        return {"id": identificador, "referencia": referencia, "filas": validadas, "valido": not any(f["errores"] for f in validadas), "aplicado": False}
    finally:
        conn.close()


def aplicar_lote(identificador, usuario, db_path=None):
    usuario = usuario.strip()
    if not usuario or len(usuario) > 100:
        raise ValueError("Indica el responsable del registro.")
    db.init_db(db_path)
    conn = db.get_connection(db_path)
    try:
        with conn:
            conn.execute("BEGIN IMMEDIATE")
            lote = conn.execute("SELECT * FROM importaciones_inventario WHERE id = ?", (identificador,)).fetchone()
            if not lote:
                raise ValueError("No se encontró el lote. Vuelve a revisar los productos.")
            if lote["estado"] == "aplicado":
                return {**json.loads(lote["resultado_json"]), "ya_aplicado": True}
            if lote["referencia"] and conn.execute("SELECT id FROM importaciones_inventario WHERE referencia=? AND estado='aplicado'", (lote["referencia"],)).fetchone():
                raise ValueError("Esta referencia de entrega ya fue registrada. Revisa la entrega antes de continuar.")
            if datetime.fromisoformat(lote["creado_en"]) < datetime.now(timezone.utc) - timedelta(days=1):
                raise ValueError("La revisión venció. Vuelve a validar el lote.")
            filas = json.loads(lote["filas_json"])
            if any(f["errores"] for f in filas):
                raise ValueError("Corrige las filas señaladas antes de registrar el lote.")
            productos = leer_productos(conn)
            fecha = ahora()
            for fila in filas:
                anterior = productos.get(fila["producto"])
                if (anterior or {}).get("existencia", 0) != fila["existencia_anterior"] or (
                    fila["accion"] == "crear" and anterior is not None):
                    raise ValueError("El inventario cambió después de la revisión. Vuelve a validar el lote.")
                if (anterior or {}).get("precio_compra_centavos") != fila["precio_anterior"]:
                    raise ValueError("El precio cambió después de la revisión. Vuelve a validar el lote.")
                nueva = fila["existencia_anterior"] + fila["cantidad"]
                conn.execute("""INSERT INTO productos_operativos (producto,nombre_clave,presentacion,existencia,requiere_refrigeracion,cuadrante_kraljic,actualizado_en)
                    VALUES (?,?,?,?,?,?,?) ON CONFLICT(producto) DO UPDATE SET existencia=excluded.existencia,
                    presentacion=excluded.presentacion,requiere_refrigeracion=excluded.requiere_refrigeracion,actualizado_en=excluded.actualizado_en""",
                    (fila["producto"], clave(fila["producto"]), fila["presentacion"], nueva,
                     int(fila["requiere_refrigeracion"]), fila["cuadrante_kraljic"], fecha))
                if fila["precio_compra_centavos"] is not None:
                    conn.execute("""INSERT INTO catalogo_precios (producto,precio_compra_centavos,tasa_iva_pct,lote_minimo,origen_precio)
                        VALUES (?,?,0,1,'capturado_iva_pendiente') ON CONFLICT(producto) DO UPDATE SET
                        precio_compra_centavos=excluded.precio_compra_centavos,
                        origen_precio=CASE WHEN catalogo_precios.origen_precio='capturado_iva_pendiente'
                            THEN 'capturado_iva_pendiente' ELSE 'capturado' END""",
                        (fila["producto"], fila["precio_compra_centavos"]))
                conn.execute("""INSERT INTO movimientos_inventario
                    (importacion_id,producto,cantidad,existencia_anterior,existencia_nueva,usuario,fecha_utc) VALUES (?,?,?,?,?,?,?)""",
                    (identificador, fila["producto"], fila["cantidad"], fila["existencia_anterior"], nueva, usuario, fecha))
                conn.execute("UPDATE ordenes SET estado='obsoleta' WHERE producto=? AND estado='pendiente'", (fila["producto"],))
            resumen = {"creados": sum(f["accion"] == "crear" for f in filas), "actualizados": sum(f["accion"] == "sumar" for f in filas),
                "unidades_agregadas": sum(f["cantidad"] for f in filas), "responsable": usuario, "fecha": fecha}
            conn.execute("UPDATE importaciones_inventario SET estado='aplicado',resultado_json=? WHERE id=?", (json.dumps(resumen), identificador))
        return {**resumen, "ya_aplicado": False}
    finally:
        conn.close()
