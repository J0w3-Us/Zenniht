"""Carga precios de compra FICTICIOS en MXN para demostrar cotizaciones.

Una unidad corresponde a la unidad del inventario; no define presentaciones
comerciales. No son precios de mercado ni cotizaciones de proveedores.
No sustituye precios positivos ya capturados. IVA y lotes son datos de prueba.
"""
import argparse
import json
import sys
from pathlib import Path

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import db

# Centavos de MXN por unidad de inventario, antes del IVA de demostración.
PRECIOS_CENTAVOS = {
    "Insulina glargina": 48000, "Insulina NPH": 19500,
    "Losartán 50 mg": 3500, "Enalapril 10 mg": 2200,
    "Amlodipino 5 mg": 2800, "Atorvastatina 20 mg": 6500,
    "Levotiroxina 100 mcg": 9500, "Metformina 850 mg": 3200,
    "Glibenclamida 5 mg": 1800, "Salbutamol inhalador": 8500,
    "Paracetamol 500 mg": 1800, "Ibuprofeno 400 mg": 2600,
    "Naproxeno 250 mg": 3000, "Omeprazol 20 mg": 2400,
    "Loratadina 10 mg": 2200, "Ambroxol jarabe": 3800,
    "Diclofenaco 50 mg": 2000, "Amoxicilina 500 mg": 5500,
    "Metamizol 500 mg": 2800, "Butilhioscina 10 mg": 4500,
    "Clorfenamina 4 mg": 1600, "Dimenhidrinato 50 mg": 3500,
    "Complejo B": 4200, "Vitamina C 500 mg": 3000,
    "Loperamida 2 mg": 2400, "Vacuna influenza": 32000,
    "Vacuna hepatitis B": 28000, "Oseltamivir 75 mg": 42000,
    "Antigripal sobres": 1200, "Jarabe tos infantil": 4800,
    "Descongestionante nasal": 5500, "Suero oral": 1400,
    "Pastillas para garganta": 2500, "Vapor mentolado": 3200,
    "Antihistamínico pediátrico": 5800, "Gasas estériles": 1200,
    "Alcohol 70%": 2200, "Algodón": 1600, "Curitas": 1800,
    "Cubrebocas": 500, "Guantes de látex": 6500,
    "Jeringa 5 ml": 600, "Termómetro digital": 7500,
    "Agua oxigenada": 1400, "Micropore": 1800,
    "Venda elástica": 2000, "Yodopovidona": 3200,
    "Pañuelos desechables": 1500, "Gel antibacterial": 2800,
    "Crema para pañal": 4500,
}


def cargar_precios_demo(db_path=None):
    db.init_db(db_path)
    conn = db.get_connection(db_path)
    try:
        productos = conn.execute("SELECT DISTINCT producto, cuadrante_kraljic FROM ventas").fetchall()
        if not productos:
            raise ValueError("Carga el inventario antes de cargar los precios de demostración.")
        desconocidos = {p["producto"] for p in productos} - PRECIOS_CENTAVOS.keys()
        if desconocidos:
            raise ValueError("El catálogo contiene productos sin precio de demostración definido.")
        insertados = 0
        with conn:
            for p in productos:
                # Conserva cualquier precio válido existente, de demostración o real.
                cursor = conn.execute("""
                    INSERT INTO catalogo_precios (
                        producto, precio_compra_centavos, tasa_iva_pct, lote_minimo, origen_precio
                    ) VALUES (?, ?, ?, 1, 'demostracion_ficticio')
                    ON CONFLICT(producto) DO UPDATE SET
                        precio_compra_centavos = excluded.precio_compra_centavos,
                        tasa_iva_pct = excluded.tasa_iva_pct,
                        lote_minimo = excluded.lote_minimo,
                        origen_precio = excluded.origen_precio
                    WHERE catalogo_precios.precio_compra_centavos <= 0
                """, (p["producto"], PRECIOS_CENTAVOS[p["producto"]],
                      16 if p["cuadrante_kraljic"] == "No crítico" else 0))
                insertados += cursor.rowcount
        return {"productos": len(productos), "precios_cargados": insertados,
                "moneda": "MXN", "origen": "demostracion_ficticio"}
    finally:
        conn.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, default=db.DB_PATH)
    args = parser.parse_args()
    print(json.dumps(cargar_precios_demo(args.db), ensure_ascii=False))
