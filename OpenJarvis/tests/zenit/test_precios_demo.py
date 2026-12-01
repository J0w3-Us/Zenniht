import db
from data.cargar_precios_demo import cargar_precios_demo
from presupuesto import calcular_presupuesto
from politica_agente import renderizar_resultado


def test_carga_los_50_precios_y_no_sobrescribe_capturados(tmp_path):
    ruta = tmp_path / "precios.db"
    db.cargar_csv(db.CSV_PATH, ruta)
    conn = db.get_connection(ruta)
    with conn:
        conn.execute("INSERT INTO catalogo_precios (producto, precio_compra_centavos) VALUES (?, ?)",
            ("Insulina glargina", 12345))
    conn.close()
    assert cargar_precios_demo(ruta)["precios_cargados"] == 49
    assert cargar_precios_demo(ruta)["precios_cargados"] == 0
    conn = db.get_connection(ruta)
    assert conn.execute("SELECT COUNT(*) FROM catalogo_precios WHERE precio_compra_centavos > 0").fetchone()[0] == 50
    fila = conn.execute("SELECT precio_compra_centavos, origen_precio FROM catalogo_precios WHERE producto = ?", ("Insulina glargina",)).fetchone()
    assert tuple(fila) == (12345, "capturado")
    assert conn.execute("SELECT COUNT(*) FROM ventas").fetchone()[0] == 4500
    conn.close()


def test_cotizacion_con_precios_demo_tiene_totales_y_origen_visible(tmp_path):
    ruta = tmp_path / "presupuesto.db"
    db.cargar_csv(db.CSV_PATH, ruta)
    cargar_precios_demo(ruta)
    # Un corte con quiebres observados permite probar presupuesto sin simular TFT.
    conn = db.get_connection(ruta)
    fecha = conn.execute("SELECT fecha FROM ventas WHERE existencia = 0 ORDER BY fecha LIMIT 1").fetchone()[0]
    catalogo = {f[0] for f in conn.execute("SELECT DISTINCT producto FROM ventas")}
    conn.close()
    res = calcular_presupuesto(fecha, db_path=ruta)
    assert res["resumen"]["total_mxn"] > 0
    assert res["resumen"]["precios_demostracion"] is True
    for p in res["financiadas"]:
        assert p["precio_compra_centavos"] > 0
        assert "sin_precio" not in p["banderas"]
        assert p["subtotal_centavos"] == p["cantidad_sugerida"] * p["precio_compra_centavos"]
        assert p["total_centavos"] == p["subtotal_centavos"] + p["iva_centavos"]
    texto = renderizar_resultado("consultar_presupuesto_reabasto", res, catalogo)
    assert "Precios ficticios de demostración" in texto
