import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient

import db
import zenit_api
from inventario_operativo import preparar_lote, aplicar_lote
from planificacion_zenit import analizar_inventario, actualizar_sugerencias, cotizar, consultar_cotizaciones
from planificacion_zenit import resolver_producto_consulta

PRODUCTO = 'Loratadina 10 mg'


@pytest.fixture
def farmacia(tmp_path, monkeypatch):
    ruta = tmp_path / 'farmacia.db'
    db.cargar_csv(db.CSV_PATH, ruta)
    conn = db.get_connection(ruta)
    with conn:
        conn.execute('UPDATE ventas SET existencia=20, unidades_vendidas=10 WHERE producto=?', (PRODUCTO,))
        conn.execute('''INSERT INTO catalogo_precios (producto, precio_compra_centavos, tasa_iva_pct, origen_precio)
            VALUES (?, 12345, 16, 'capturado')''', (PRODUCTO,))
    conn.close()
    monkeypatch.setattr(zenit_api, 'DB_PATH', ruta)
    import agente_zenit
    monkeypatch.setattr(agente_zenit.httpx, 'post', lambda *a, **k: pytest.fail('Estas consultas no deben necesitar Ollama'))
    return ruta, TestClient(zenit_api.app)


def producto(analisis):
    return next(p for p in analisis['productos'] if p['producto'] == PRODUCTO)


def test_cobertura_considera_stock_demanda_y_no_inventa_tft(farmacia):
    ruta, api = farmacia
    p = producto(analizar_inventario(ruta))
    assert p['demanda_diaria'] == 10
    assert p['dias_cobertura'] == 2
    assert p['cantidad_sugerida'] == 80
    assert p['existencia_estimada_7d'] == 0
    assert p['riesgo_tft'] is None
    assert p['nivel'] == 'critico'
    assert producto(api.get('/api/zenit/estado').json()['analisis']) == p


def test_nuevo_sin_historial_no_recibe_cantidad_ni_probabilidad(farmacia):
    ruta, _ = farmacia
    filas = [{'producto': 'Medicamento nuevo 5 mg', 'cantidad': '20', 'precio': '40', 'presentacion': 'caja', 'refrigeracion': 'no'}]
    lote = preparar_lote(filas, 'nuevo', ruta, modo='crear')
    aplicar_lote(lote['id'], 'Ana', ruta)
    p = next(p for p in analizar_inventario(ruta)['productos'] if p['producto'] == filas[0]['producto'])
    assert p['demanda_diaria'] is None and p['dias_cobertura'] is None
    assert p['cantidad_sugerida'] is None and p['riesgo_tft'] is None


def test_sugerencias_idempotentes_aprobar_no_simula_un_pedido(farmacia):
    ruta, api = farmacia
    respuesta = api.post('/api/zenit/sugerencias/actualizar').json()
    orden = next(o for o in respuesta['ordenes'] if o['producto'] == PRODUCTO)
    assert orden['cantidad_sugerida'] == 80 and orden['origen'] == 'cobertura'
    assert api.post(f"/api/zenit/ordenes/{orden['id']}/aprobar").status_code == 200
    actualizar_sugerencias(ruta)
    ordenes = [o for o in db.obtener_ordenes(ruta) if o['producto'] == PRODUCTO]
    assert len(ordenes) == 1 and ordenes[0]['estado'] == 'aprobada'
    assert producto(analizar_inventario(ruta))['unidades_en_transito'] == 0
    assert producto(analizar_inventario(ruta))['cantidad_sugerida'] == 80


def test_sugerencia_obsoleta_y_pedido_emitido_no_se_recomienda_dos_veces(farmacia):
    ruta, api = farmacia
    actualizar_sugerencias(ruta)
    orden = next(o for o in db.obtener_ordenes(ruta) if o['producto'] == PRODUCTO)
    conn = db.get_connection(ruta)
    with conn:
        conn.execute("INSERT INTO ordenes(producto,cuadrante_kraljic,cantidad_sugerida,probabilidad_desabasto,estado,fecha_corte) VALUES (?, 'No crítico', 80, 0, 'emitida', '2026-10-22')", (PRODUCTO,))
    conn.close()
    assert producto(analizar_inventario(ruta))['cantidad_sugerida'] == 0
    assert api.post(f"/api/zenit/ordenes/{orden['id']}/aprobar").status_code == 409
    actualizar_sugerencias(ruta)
    assert next(o for o in db.obtener_ordenes(ruta) if o['id'] == orden['id'])['estado'] == 'obsoleta'


def test_entrada_recalcula_sin_tocar_historia_o_csv(farmacia):
    ruta, _ = farmacia
    conn = db.get_connection(ruta)
    antes = [tuple(f) for f in conn.execute('SELECT * FROM ventas ORDER BY producto, fecha')]
    conn.close()
    lote = preparar_lote([{'producto': PRODUCTO, 'cantidad': '200'}], 'entrada', ruta, modo='sumar')
    aplicar_lote(lote['id'], 'Ana', ruta)
    p = producto(analizar_inventario(ruta))
    assert p['existencia'] == 220 and p['dias_cobertura'] == 22 and p['cantidad_sugerida'] == 0
    assert p['historial_anterior_al_stock']
    conn = db.get_connection(ruta)
    assert [tuple(f) for f in conn.execute('SELECT * FROM ventas ORDER BY producto, fecha')] == antes
    conn.close()


def test_cotizacion_especifica_calcula_centavos_y_snapshot_inmutable(farmacia):
    ruta, api = farmacia
    solicitud = {'filas': [{'producto': 'lorátadina', 'cantidad': '20'}]}
    quote = api.post('/api/zenit/cotizaciones', json=solicitud).json()
    assert quote['resumen']['subtotal_centavos'] == 246900
    assert quote['resumen']['iva_centavos'] == 39504
    assert quote['resumen']['total_centavos'] == 286404
    assert api.post('/api/zenit/cotizaciones', json=solicitud).json()['id'] == quote['id']
    conn = db.get_connection(ruta)
    with conn:
        conn.execute('UPDATE catalogo_precios SET precio_compra_centavos=1 WHERE producto=?', (PRODUCTO,))
    conn.close()
    assert api.get(f"/api/zenit/cotizaciones/{quote['id']}").json()['resumen']['total_centavos'] == 286404
    assert api.get('/api/zenit/cotizaciones/9999').status_code == 404
    assert len(consultar_cotizaciones(ruta)) == 1
    assert db.obtener_ordenes(ruta) == []


def test_presupuesto_cero_y_sin_precio_no_se_financian(farmacia):
    ruta, _ = farmacia
    filas = [{'producto': PRODUCTO, 'cantidad': 20}, {'producto': 'Paracetamol 500 mg', 'cantidad': 5}]
    quote = cotizar(filas, techo_mxn=0, db_path=ruta)
    assert not quote['financiadas'] and len(quote['no_financiadas']) == 2
    assert quote['resumen']['total_centavos'] == 0
    assert any('sin_precio' in p['banderas'] for p in quote['no_financiadas'])
    assert all(p['motivo_exclusion'] for p in quote['no_financiadas'])


@pytest.mark.parametrize('filas,techo', [([{'producto': PRODUCTO, 'cantidad': 0}], None),
    ([{'producto': 'Inexistente', 'cantidad': 10}], None),
    ([{'producto': PRODUCTO, 'cantidad': 1}] * 2, None),
    ([{'producto': PRODUCTO, 'cantidad': 1}], -1),
    ([{'producto': PRODUCTO, 'cantidad': 1}], float('inf'))])
def test_cotizacion_invalida_no_guarda(farmacia, filas, techo):
    ruta, _ = farmacia
    with pytest.raises(ValueError):
        cotizar(filas, techo, ruta)
    assert consultar_cotizaciones(ruta) == []


def test_agente_resuelve_cobertura_cotizaciones_y_movimientos_sin_llm(farmacia):
    ruta, api = farmacia
    for mensaje, esperado in [
        ('¿Qué medicamentos debo comprar?', 'cobertura'),
        ('Cotiza 20 cajas de Loratadina', 'ZEN-'),
        ('Muéstrame el historial de cotizaciones', 'ZEN-'),
        ('Muestra el historial de entradas', 'entradas'),
    ]:
        response = api.post('/api/zenit/agente/chat', json={'mensaje': mensaje})
        assert response.status_code == 200
        assert esperado in response.json()['respuesta']
    # Ninguna de estas consultas es una venta ni una entrada de stock.
    conn = db.get_connection(ruta)
    assert conn.execute('SELECT COUNT(*) FROM movimientos_inventario').fetchone()[0] == 0
    conn.close()
    assert len(consultar_cotizaciones(ruta)) == 1


def test_cotizar_reabasto_usa_historia_y_no_exige_alerta_tft(farmacia):
    ruta, _ = farmacia
    quote = cotizar(db_path=ruta)
    p = next(p for p in quote['financiadas'] if p['producto'] == PRODUCTO)
    assert p['cantidad'] == 80


def test_sin_ventas_no_inventa_demanda_y_iva_pendiente_es_explicito(farmacia):
    ruta, _ = farmacia
    conn = db.get_connection(ruta)
    with conn:
        conn.execute('UPDATE ventas SET unidades_vendidas=0 WHERE producto=?', (PRODUCTO,))
        conn.execute("UPDATE catalogo_precios SET origen_precio='capturado_iva_pendiente' WHERE producto=?", (PRODUCTO,))
    conn.close()
    assert producto(analizar_inventario(ruta))['cantidad_sugerida'] is None
    assert cotizar([{'producto': PRODUCTO, 'cantidad': 5}], db_path=ruta)['resumen']['iva_por_confirmar']


def test_consultas_producto_y_lista_actuales_no_requieren_llm(farmacia):
    _, api = farmacia
    respuesta = api.post('/api/zenit/agente/chat', json={'mensaje': 'Dame el precio de Loratadina'}).json()
    assert '$123.45' in respuesta['respuesta']
    assert 'Cobertura estimada' in respuesta['respuesta']
    respuesta = api.post('/api/zenit/agente/chat', json={'mensaje': 'Muéstrame los productos con mayor cantidad'}).json()
    assert 'mayores existencias' in respuesta['respuesta']
    respuesta = api.post('/api/zenit/agente/chat', json={'mensaje': 'Consulta la cobertura de Loratadina'}).json()
    assert PRODUCTO in respuesta['respuesta'] and 'Paracetamol' not in respuesta['respuesta']


@pytest.mark.parametrize('mensaje', [
    'realiza una cotización de 20 cajas de Losartán',
    '  Realiza una cotizacion de 20 cajas de Losartan  ',
    '¿Puedes realizar una cotización de 20 cajas de Losartán?',
    'Por favor, cotiza 20 cajas de Losartán',
    'Hazme una cotización de 20 cajas de Losartán',
    'Prepara una cotización para 20 cajas de Losartán',
    'Cotizar 20 cajas de Losartán',
    'Cotización de 20 cajas de Losartán',
])
def test_cotizacion_natural_con_verbo_y_acento(farmacia, mensaje):
    ruta, api = farmacia
    conn = db.get_connection(ruta)
    nombre = conn.execute("SELECT DISTINCT producto FROM ventas WHERE producto LIKE 'Losart%'").fetchone()[0]
    with conn:
        conn.execute('INSERT INTO catalogo_precios(producto,precio_compra_centavos,tasa_iva_pct) VALUES (?,20000,0)', (nombre,))
    conn.close()
    respuesta = api.post('/api/zenit/agente/chat', json={'mensaje': mensaje})
    assert respuesta.status_code == 200
    assert 'ZEN-' in respuesta.json()['respuesta']
    documentos = consultar_cotizaciones(ruta)
    assert len(documentos) == 1
    assert documentos[0]['financiadas'][0]['producto'] == nombre
    assert documentos[0]['financiadas'][0]['cantidad'] == 20
    assert documentos[0]['resumen']['subtotal_centavos'] == 400000


@pytest.mark.parametrize('consulta,esperado', [
    ('losartan', 'Losartán 50 mg'), ('losart', 'Losartán 50 mg'),
    ('losartn', 'Losartán 50 mg'), ('el medicamento losartan', 'Losartán 50 mg'),
    ('glargina', 'Insulina glargina'), ('parac', 'Paracetamol 500 mg'),
    ('paracetmol', 'Paracetamol 500 mg'),
])
def test_busqueda_flexible_de_nombres(consulta, esperado):
    catalogo = ['Losartán 50 mg', 'Insulina glargina', 'Insulina NPH', 'Paracetamol 500 mg']
    assert resolver_producto_consulta(consulta, catalogo) == esperado


@pytest.mark.parametrize('consulta', ['insulina', 'losartan', 'losartn'])
def test_variantes_ambiguas_muestran_opciones_sin_elegir(consulta):
    catalogo = ['Losartán 50 mg', 'Losartán 100 mg', 'Insulina glargina', 'Insulina NPH']
    with pytest.raises(ValueError, match='varias opciones') as exc:
        resolver_producto_consulta(consulta, catalogo)
    assert '- ' in str(exc.value)


def test_busqueda_no_sustituye_una_dosis_por_otra():
    assert resolver_producto_consulta('losartan 100mg', ['Losartán 50 mg', 'Losartán 100 mg']) == 'Losartán 100 mg'
    with pytest.raises(ValueError):
        resolver_producto_consulta('losartan 100 mg', ['Losartán 50 mg'])
    with pytest.raises(ValueError):
        resolver_producto_consulta('abcxyz', ['Losartán 50 mg'])


def test_agente_cotiza_erratas_y_muestra_nombre_resuelto(farmacia):
    ruta, api = farmacia
    respuesta = api.post('/api/zenit/agente/chat', json={'mensaje': 'Realiza una cotización de 20 cajas de Loratdina'}).json()
    assert 'ZEN-' in respuesta['respuesta']
    assert 'Loratadina 10 mg' in respuesta['respuesta']
    assert consultar_cotizaciones(ruta)[0]['financiadas'][0]['cantidad'] == 20


def test_agente_no_guarda_cotizacion_si_hay_dos_presentaciones(farmacia):
    ruta, api = farmacia
    lote = preparar_lote([{'producto': 'Loratadina 20 mg', 'cantidad': '10', 'precio': '150',
        'presentacion': 'caja', 'refrigeracion': 'no'}], 'otra presentacion', ruta, modo='crear')
    aplicar_lote(lote['id'], 'Ana', ruta)
    respuesta = api.post('/api/zenit/agente/chat', json={'mensaje': 'Cotiza 20 cajas de Loratdina'}).json()
    assert 'varias opciones' in respuesta['respuesta']
    assert 'Loratadina 10 mg' in respuesta['respuesta'] and 'Loratadina 20 mg' in respuesta['respuesta']
    assert consultar_cotizaciones(ruta) == []


@pytest.mark.parametrize('mensaje', [
    'Realiza una cotización de insulina', 'Cotiza insulina',
    'Cotización de insulina con presupuesto de $5000', 'Cotiza 20 cajas de insulina',
])
def test_insulina_no_se_convierte_en_cotizacion_general(farmacia, mensaje):
    ruta, api = farmacia
    respuesta = api.post('/api/zenit/agente/chat', json={'mensaje': mensaje}).json()['respuesta']
    assert 'varias opciones' in respuesta
    assert 'Insulina glargina' in respuesta and 'Insulina NPH' in respuesta
    assert 'Loratadina' not in respuesta and 'Paracetamol' not in respuesta
    assert consultar_cotizaciones(ruta) == []


def test_producto_sin_cantidad_pide_unidades_sin_cotizar_otras_cosas(farmacia):
    ruta, api = farmacia
    respuesta = api.post('/api/zenit/agente/chat', json={'mensaje': 'Cotiza Loratadina'}).json()['respuesta']
    assert 'Cuántas unidades' in respuesta and PRODUCTO in respuesta
    assert 'Paracetamol' not in respuesta
    assert consultar_cotizaciones(ruta) == []


def test_solo_una_peticion_explicita_cotiza_reabasto_completo(farmacia):
    ruta, api = farmacia
    respuesta = api.post('/api/zenit/agente/chat', json={'mensaje': 'Cotiza el reabasto con presupuesto de $5000'}).json()['respuesta']
    assert 'ZEN-' in respuesta
    assert consultar_cotizaciones(ruta)[0]['tipo'] == 'reabasto'


@pytest.mark.parametrize('mensaje', [
    'realiza una cotización de los medicamentos con un presupuesto de $10,000',
    'Cotiza los productos con presupuesto de 10,000.00 MXN',
    'Cotiza el reabasto con presupuesto de $10,000',
])
def test_cotizacion_general_con_presupuesto_y_separador_de_miles(farmacia, mensaje):
    ruta, api = farmacia
    respuesta = api.post('/api/zenit/agente/chat', json={'mensaje': mensaje}).json()
    assert 'ZEN-' in respuesta['respuesta']
    assert 'Reabasto sugerido' in respuesta['respuesta']
    assert 'Presupuesto máximo: $10,000' in respuesta['respuesta']
    assert 'No encontré una coincidencia' not in respuesta['respuesta']
    quote = consultar_cotizaciones(ruta)[0]
    assert quote['tipo'] == 'reabasto'
    assert quote['estado'] == 'pendiente'
    assert quote['resumen']['techo_presupuestal_mxn'] == 10000
    assert quote['resumen']['total_mxn'] <= 10000
    assert quote['id'] in {q['id'] for q in respuesta['estado_actualizado']['cotizaciones_pendientes']}


def test_cotizacion_de_producto_especifico_con_presupuesto_de_miles(farmacia):
    ruta, api = farmacia
    respuesta = api.post('/api/zenit/agente/chat', json={
        'mensaje': 'Cotiza 20 cajas de Loratadina con un presupuesto de $10,000',
    }).json()
    assert 'ZEN-' in respuesta['respuesta']
    quote = consultar_cotizaciones(ruta)[0]
    assert quote['tipo'] == 'productos_solicitados'
    assert len(quote['financiadas']) == 1
    assert quote['financiadas'][0]['cantidad'] == 20
    assert quote['resumen']['techo_presupuestal_mxn'] == 10000


@pytest.mark.parametrize('mensaje', [
    'Realiza una cotización de un 10 cajas de Insulina NPH',
    'Realiza una cotización de 10 cajas de Insulina NPH',
    'Quiero una cotización de unas 10 cajas de Insulina NPH',
    'Necesito una cotización de 10 cajas de Insulina NPH, por favor',
])
def test_articulo_antes_de_cantidad_no_forma_parte_del_medicamento(farmacia, mensaje):
    ruta, api = farmacia
    conn = db.get_connection(ruta)
    with conn:
        conn.execute("INSERT INTO catalogo_precios(producto,precio_compra_centavos,tasa_iva_pct) VALUES ('Insulina NPH',20000,0)")
    conn.close()
    respuesta = api.post('/api/zenit/agente/chat', json={'mensaje': mensaje}).json()['respuesta']
    assert 'ZEN-' in respuesta and 'Insulina NPH' in respuesta
    assert 'Loratadina' not in respuesta and 'Insulina glargina' not in respuesta
    quote = consultar_cotizaciones(ruta)[0]
    assert len(quote['financiadas']) == 1
    assert quote['financiadas'][0]['producto'] == 'Insulina NPH'
    assert quote['financiadas'][0]['cantidad'] == 10
    assert quote['resumen']['subtotal_centavos'] == 200000


def test_cotizaciones_manual_y_chat_quedan_en_sugerencias(farmacia):
    _, api = farmacia
    manual = api.post('/api/zenit/cotizaciones', json={'filas': [{'producto': PRODUCTO, 'cantidad': 20}]}).json()
    assert manual['estado'] == 'pendiente' and manual['resuelto_en'] is None
    chat = api.post('/api/zenit/agente/chat', json={'mensaje': 'Cotiza 10 cajas de Loratadina'}).json()
    assert 'pendiente en Sugerencias' in chat['respuesta']
    pendientes = chat['estado_actualizado']['cotizaciones_pendientes']
    assert len(pendientes) == 2
    assert {p['financiadas'][0]['cantidad'] for p in pendientes} == {10, 20}
    assert all(q['estado'] == 'pendiente' for q in pendientes)


def test_cotizaciones_manual_y_chat_comparten_una_secuencia_de_folios(farmacia):
    ruta, api = farmacia
    manual_primera = api.post('/api/zenit/cotizaciones', json={
        'filas': [{'producto': PRODUCTO, 'cantidad': 5}],
    }).json()
    chat = api.post('/api/zenit/agente/chat', json={
        'mensaje': 'Cotiza 10 cajas de Loratadina',
    }).json()
    manual_siguiente = api.post('/api/zenit/cotizaciones', json={
        'filas': [{'producto': PRODUCTO, 'cantidad': 15}],
    }).json()
    historial = consultar_cotizaciones(ruta)
    assert [q['id'] for q in reversed(historial)] == [
        manual_primera['id'], manual_primera['id'] + 1, manual_primera['id'] + 2,
    ]
    assert [q['folio'] for q in reversed(historial)] == [
        manual_primera['folio'], f"ZEN-{manual_primera['id'] + 1:06d}", manual_siguiente['folio'],
    ]
    assert historial[1]['folio'] in chat['respuesta']


@pytest.mark.parametrize('decision', ['aprobada', 'rechazada'])
def test_decision_de_cotizacion_persiste_sin_pedidos_ni_cambios_de_stock(farmacia, decision):
    ruta, api = farmacia
    antes = api.get('/api/zenit/estado').json()['productos']
    q = cotizar([{'producto': PRODUCTO, 'cantidad': 20}], db_path=ruta)
    respuesta = api.post(f"/api/zenit/cotizaciones/{q['id']}/decision", json={'estado': decision})
    assert respuesta.status_code == 200
    datos = respuesta.json()
    assert datos['cotizacion']['estado'] == decision
    assert datos['cotizacion']['resuelto_en']
    assert datos['cotizacion']['financiadas'] == q['financiadas']
    assert datos['estado']['cotizaciones_pendientes'] == []
    assert datos['estado']['productos'] == antes
    assert db.obtener_ordenes(ruta) == []
    assert api.get(f"/api/zenit/cotizaciones/{q['id']}").json()['estado'] == decision
    assert api.post(f"/api/zenit/cotizaciones/{q['id']}/decision", json={'estado': decision}).status_code == 409
    nueva = cotizar([{'producto': PRODUCTO, 'cantidad': 20}], db_path=ruta)
    assert nueva['id'] != q['id'] and nueva['estado'] == 'pendiente'
    assert consultar_cotizaciones(ruta, q['id'])[0]['estado'] == decision


def test_cotizacion_sin_partidas_validas_solo_puede_rechazarse(farmacia):
    ruta, api = farmacia
    q = cotizar([{'producto': PRODUCTO, 'cantidad': 20}], techo_mxn=0, db_path=ruta)
    assert api.post(f"/api/zenit/cotizaciones/{q['id']}/decision", json={'estado': 'aprobada'}).status_code == 409
    assert api.post(f"/api/zenit/cotizaciones/{q['id']}/decision", json={'estado': 'rechazada'}).status_code == 200
    assert api.post('/api/zenit/cotizaciones/99999/decision', json={'estado': 'aprobada'}).status_code == 409
    assert api.post(f"/api/zenit/cotizaciones/{q['id']}/decision", json={'estado': 'inventada'}).status_code == 422


def test_decisiones_simultaneas_no_sobrescriben_la_primera(farmacia):
    ruta, api = farmacia
    q = cotizar([{'producto': PRODUCTO, 'cantidad': 20}], db_path=ruta)
    with ThreadPoolExecutor(max_workers=2) as pool:
        resultados = list(pool.map(lambda estado: api.post(f"/api/zenit/cotizaciones/{q['id']}/decision", json={'estado': estado}).status_code,
            ['aprobada', 'rechazada']))
    assert sorted(resultados) == [200, 409]
    assert consultar_cotizaciones(ruta, pendientes=True) == []


def test_migracion_cotizaciones_anteriores_conserva_documento(tmp_path):
    ruta = tmp_path / 'anterior.db'
    conn = sqlite3.connect(ruta)
    conn.execute('CREATE TABLE cotizaciones_zenit (id INTEGER PRIMARY KEY, huella TEXT UNIQUE NOT NULL, documento_json TEXT NOT NULL, creado_en TEXT NOT NULL)')
    conn.execute('INSERT INTO cotizaciones_zenit VALUES (1, ?, ?, ?)', ('huella', json.dumps({'nota': 'Cotización anterior'}), '2026-11-30'))
    conn.commit(); conn.close()
    db.init_db(ruta)
    q = consultar_cotizaciones(ruta)[0]
    assert q['nota'] == 'Cotización anterior' and q['estado'] == 'pendiente'
    assert q['resuelto_en'] is None
