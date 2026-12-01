# Manual de Operación y Referencia Local de ZENIT

## Precios para demostrar cotizaciones

Los 50 productos del catálogo cuentan con precios ficticios de compra en MXN,
guardados en centavos en `catalogo_precios`. La fuente
`origen_precio = demostracion_ficticio` identifica estos datos; las cotizaciones
que los utilicen muestran que son de demostración. Los impuestos y lotes de
este catálogo son parámetros de prueba, no condiciones de un proveedor.

Para reproducir la carga, después de cargar el inventario y desde `OpenJarvis/`:

```powershell
.\.venv\Scripts\python.exe -m data.cargar_precios_demo
```

La carga completa precios ausentes o no positivos y conserva precios válidos
existentes. Si se regenera la base con el generador de datos, volver a ejecutar
este comando. Los importes editables están en `data/cargar_precios_demo.py`.

> **Actualización de entrenamiento, 23 de noviembre:** seguir
> [Entrenamiento validado](./ENTRENAMIENTO_VALIDADO.md) para el flujo vigente de
> ajuste, validación, evaluación y activación de candidatas. Los checkpoints
> nuevos clasifican el evento semanal directamente y se guardan por versión.

Este documento es una guía práctica (**How-To / Referencia técnica**) para desarrolladores, operadores y agentes de IA. Describe cómo preparar, ejecutar y validar el sistema ZENIT en un entorno 100% local y sin conexión a Internet.

---

## 1. Requisitos Previos y Entorno

- **Sistema Operativo:** Windows, Linux o macOS.
- **Python:** Entorno virtual `.venv` con las dependencias fijadas en `OpenJarvis/requirements.txt` (PyTorch CPU, `pytorch-forecasting`, FastAPI, Uvicorn, pytest).
- **Node.js:** Versión `>=22.22` con `npm` (`>=11.19.0`), según `OpenJarvis/frontend/package.json`.
- **Costo Financiero:** **0.00 MXN** (sin dependencias en la nube ni APIs comerciales requeridas durante la ejecución).

> **Importante:** Todos los comandos del backend, datos, modelo y pruebas se ejecutan dentro de la carpeta `OpenJarvis/`, **no** desde la raíz del repositorio. No instales `OpenJarvis/pyproject.toml` (pertenece al proyecto base OpenJarvis); usa únicamente `OpenJarvis/requirements.txt`.

---

## 2. Preparación Única del Entorno

### Backend y modelo (Python)
```powershell
cd OpenJarvis
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```
*(En Windows PowerShell, si el sistema bloquea scripts `.ps1`, ejecuta una sola vez: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.)*

### Frontend (Node.js)
```powershell
cd OpenJarvis\frontend
npm install
```

### Agente conversacional local (Ollama)
Para usar el chat principal del **Agente ZENIT** 100% local (sin API keys ni créditos):
1. Instala **Ollama** desde `https://ollama.com` y asegúrate de que esté corriendo en `http://127.0.0.1:11434`.
2. Descarga un modelo ligero compatible con *tool calling* (recomendado `qwen2.5:3b`):
```powershell
ollama pull qwen2.5:3b
```
*(El agente usa Ollama para interpretar consultas y entradas de inventario mediante funciones controladas; nunca ejecuta SQL generado por el modelo, reemplaza al TFT ni aprueba órdenes automáticamente.)*

---

## 3. Flujo de Ejecución Rápida (Paso a Paso)

Ejecuta los pasos 1 a 4 desde la carpeta `OpenJarvis/` con el entorno virtual `.venv` activo:

### Paso 1: Generar los Datos Canónicos Sintéticos
Genera el archivo `data/ventas.csv` y la base de datos `data/zenith.db` con semilla fija (50 productos × 90 días = 4,500 registros):
```powershell
python data\generar_datos.py
```

### Paso 2: Entrenar y Configurar Modelos (TFT y LLM Ollama)
El script de entrenamiento soporta tanto el modelo predictivo de series temporales como la configuración del modelo conversacional con el prompt externo:

```powershell
# A) Entrenar Temporal Fusion Transformer (TFT)
python -m modelo.entrenar_tft tft --epochs 45 --hidden-size 16 --evaluar

# B) Acondicionar modelo local en Ollama con el prompt oficial de Zenit
python -m modelo.entrenar_tft ollama --base qwen2.5:3b --nombre zenit

# C) Modo directo compatible por defecto
python -m modelo.entrenar_tft --epochs 45 --evaluar
```

> **Selección Automática de IA:**  
> Cuando el usuario no especifica un modelo, el backend detecta automáticamente los modelos disponibles en Ollama (`http://127.0.0.1:11434`) y selecciona el óptimo según esta prioridad:
> 1. Modelo solicitado explícitamente en el chat (si está instalado).
> 2. Variable de entorno `ZENIT_OLLAMA_MODEL` (si está definida).
> 3. Modelo personalizado `zenit` (generado por `entrenar_tft.py ollama`).
> 4. Modelos recomendados: `qwen2.5:3b` > `qwen2.5:7b` > `llama3.2:3b` > `llama3.1:8b` > `mistral:7b`.
> 5. Si ninguno coincide, selecciona automáticamente el primer modelo disponible en Ollama.

### Paso 3: Ejecutar la Suite de Pruebas Automatizadas
Verifica el universo cerrado, SQLite, el modelo TFT y la API local:
```powershell
python -m pytest -q --noconftest tests\zenit
```
*(Se usa `--noconftest` para evitar cargar `tests/conftest.py` heredado de OpenJarvis, que requiere dependencias externas no usadas por ZENIT.)*

Para medir el tiempo de inferencia en CPU (30 lotes de 50 productos + calentamiento):
```powershell
python -m modelo.medir_rendimiento
```

### Paso 4: Iniciar el Backend de la API Local
Inicia el servidor local de FastAPI en el puerto 8000:
```powershell
python -m uvicorn zenit_api:app --host 127.0.0.1 --port 8000
```
> Endpoints clave disponibles:
> - `GET /api/zenit/estado` - Devuelve existencias del último corte y alertas activas.
> - `POST /api/zenit/cargar` / `POST /api/zenit/cargar-local` - Valida y carga el CSV canónico en SQLite.
> - `POST /api/zenit/predecir` - Ejecuta la inferencia TFT para una fecha de corte dada.
> - `POST /api/zenit/ordenes/{id}/aprobar` - Aprueba manualmente una orden sugerida.

### Paso 5: Iniciar la Interfaz Web (Vite + React)
En una terminal separada, accede a `OpenJarvis\frontend` y levanta el entorno de desarrollo:
```powershell
cd OpenJarvis\frontend
npm run dev
```
La aplicación abrirá automáticamente en: `http://localhost:5173/zenit`

---

## Registro de inventario por lotes

En Inventario hay dos formularios separados, ambos con filas para hasta 200 medicamentos:

- **Sumar existencias**: selecciona cada medicamento del catálogo e indica la cantidad recibida. Muestra sus existencias actuales y presentación. No admite productos nuevos ni cambia precios o refrigeración.
- **Registrar medicamentos nuevos**: introduce nombre, cantidad inicial, precio, presentación y refrigeración. Rechaza medicamentos ya existentes y te indica que uses Sumar existencias. Los acentos, mayúsculas y espacios se normalizan al comparar nombres.

Ambos formularios validan automáticamente al guardar y muestran SweetAlert de éxito o error. No hay un botón de revisión previa. La separación también se valida en el servidor, evitando crear medicamentos desde una operación de suma.

También puedes pedir el registro directamente en el chat: `Agrega 20 cajas de Loratadina` o `Agrega 10 cajas de Losartan 50 mg, precio $200, no refrigerado`. El agente valida los datos, registra el movimiento y devuelve las nuevas existencias sin abrir el formulario. Si falta precio, presentación o refrigeración de un producto nuevo, o el nombre es ambiguo, no aplica cambios y solicita la instrucción completa corregida. Las peticiones de formato libre requieren Ollama; los ejemplos estructurados se interpretan localmente. Los movimientos se identifican como `Empleado por chat`, sin atribuirlos a una identidad autenticada. Cada mensaje de registro enviado desde la web tiene un identificador para evitar duplicarlo al reintentar la misma operación.

El flujo es **elegir el formulario → llenar filas y responsable → guardar el lote completo**. Los nombres ambiguos y las filas duplicadas deben corregirse antes de guardar. Los precios son de compra, en MXN por unidad de inventario; no se convierten cajas a tabletas. En Sumar existencias se conserva el precio registrado. El tratamiento de IVA de productos nuevos queda pendiente de definición y se advierte en las cotizaciones.

El formulario muestra solo la fecha local actual en un campo gris deshabilitado, sin foco ni edición. Internamente conserva una referencia con hora para distinguir entregas del mismo día. Indica el responsable para registrar el movimiento. El nombre del responsable es un dato de trazabilidad, no una autenticación de usuario. El registro es una sola transacción: un error no deja el lote aplicado parcialmente. Reintentar el mismo lote no vuelve a sumar existencias. Para otra entrega, abre un nuevo formulario.

Los movimientos y productos nuevos se guardan en el inventario operativo sin alterar el CSV ni las ventas históricas de entrenamiento. Los productos nuevos aparecen en el inventario y las consultas, pero no reciben predicciones inventadas. Las predicciones anteriores de productos con existencias modificadas dejan de mostrarse hasta integrar sus movimientos en el flujo predictivo; las sugerencias pendientes asociadas quedan obsoletas.

Después de actualizar el código, instala las dependencias de `OpenJarvis/requirements.txt` y reinicia tu backend para habilitar estos endpoints:

- `POST /api/zenit/importaciones/preparar`: prepara filas o texto.
- `POST /api/zenit/importaciones/archivo`: extrae y prepara un documento.
- `POST /api/zenit/importaciones/{id}/aplicar`: registra el lote revisado.

## Análisis de cobertura, sugerencias y cotizaciones

ZENIT utiliza la base de prueba. No registra ventas, no implementa un punto de venta y no se conecta a una farmacia real. Las nuevas tablas se crean al iniciar las operaciones con el backend actualizado; no se modifica el CSV de entrenamiento ni se sustituye el checkpoint TFT.

**Inventario** muestra la cobertura estimada por medicamento. **Sugerencias** incluye un análisis de existencias actuales, consumo diario estimado, cobertura y stock esperado en siete días. **Actualizar sugerencias** propone cantidades para cubrir diez días, redondeadas al lote mínimo y ordenadas por Kraljic y cobertura. También puedes generar ese análisis mediante el agente. Cada sugerencia sigue requiriendo aprobación humana individual.

La cobertura usa las últimas catorce observaciones de ventas disponibles con stock positivo. Se requieren al menos siete observaciones históricas y tres con stock disponible, además de consumo positivo. Si no hay datos suficientes, no se inventan demanda, cobertura, cantidades ni probabilidades. Las entradas actualizan el escenario de cobertura; no se presentan como un nuevo entrenamiento del TFT. Si las entradas son posteriores al historial, se advierte que el escenario supone mantener el consumo histórico. La probabilidad TFT permanece vinculada a su corte histórico y se oculta para productos con stock modificado.

Solo las órdenes **emitidas** se descuentan como mercancía en tránsito. Aprobar una sugerencia no emite pedidos ni modifica stock. Repetir un análisis sin cambios conserva las órdenes y sus aprobaciones. Cuando el inventario invalida una sugerencia, se marca obsoleta; el servidor bloquea la aprobación de sugerencias de cobertura desactualizadas.

En **Cotizaciones** puedes cotizar el reabasto calculado o seleccionar medicamentos y cantidades específicas, aunque no tengan una alerta de desabasto. El presupuesto máximo es opcional; un presupuesto de cero no financia partidas. Los importes se calculan en centavos y el IVA se redondea por partida. Las partidas sin precio o que exceden el presupuesto se muestran excluidas con su motivo. Los precios de demostración y el IVA pendiente se identifican; los proveedores no registrados aparecen como no asignados.

Las cotizaciones con partidas se guardan con folio `ZEN-000001`, sin alterar existencias ni crear pedidos. Son instantáneas: cambiar un precio posteriormente no modifica una cotización guardada. Repetir exactamente la misma cotización conserva su folio mientras esté pendiente. Si ya se aceptó o rechazó, una nueva solicitud crea otro folio pendiente y conserva la decisión anterior. La web permite abrir las últimas treinta cotizaciones, consultar su estado y descargar el detalle en PDF. El PDF indica si sigue pendiente o si fue aceptada o rechazada. El generador CSV también está disponible como función interna y protege las celdas de texto contra fórmulas.

Toda cotización generada por el chat o por el formulario entra automáticamente a **Sugerencias → Cotizaciones por revisar**. El formulario abre Sugerencias al guardarla; el agente informa que quedó pendiente. Se pueden desplegar las partidas, revisar precios, IVA, exclusiones y total, y pulsar **Aceptar** o **Rechazar**. Solo puede decidirse una vez; decisiones simultáneas no sobrescriben la primera. Una cotización sin partidas con importe válido permite rechazo pero no aceptación. La decisión y su fecha quedan guardadas y visibles en el historial y el CSV; no emiten pedidos, generan ventas ni cambian stock. El conteo de Sugerencias incluye órdenes pendientes y cotizaciones pendientes. Las cotizaciones anteriores a esta actualización se conservan y quedan pendientes de revisión.

El folio `ZEN-000001` usa una única secuencia para chat y formulario, asignada en el momento de guardar. Si una cotización manual conserva `ZEN-000002` y después el chat genera `ZEN-000005`, ambos números pertenecen al mismo historial; la próxima cotización nueva recibe el siguiente folio disponible sin importar dónde se solicite. Una propuesta pendiente idéntica reutiliza su folio, tal como se explica arriba.

Para cotizar no hace falta escribir el nombre completo: se admiten nombres parciales, diferencias de acentos y mayúsculas y pequeñas erratas, siempre que exista una coincidencia clara. Por ejemplo, `Losartan`, `Losartn` o `glargina` pueden resolverse al nombre del catálogo. El resultado muestra el nombre resuelto. Si hay varias opciones, el agente las lista y no guarda la cotización hasta que se especifique la dosis o variante junto al nombre. Una dosis indicada nunca se sustituye automáticamente por otra. Esta búsqueda flexible se aplica a cotizaciones; los formularios de suma siguen seleccionando productos existentes.

Una cotización sin cantidad, como `Cotiza insulina`, nunca se convierte en una cotización de todo el inventario: muestra solo sus variantes o pregunta cuántas unidades se necesitan. La cotización general por chat requiere una petición explícita como `Cotiza el reabasto`.

También se acepta `Realiza una cotización de los medicamentos con un presupuesto de $10,000`: se interpreta como una cotización del reabasto sugerido sujeta a ese límite, no como el nombre de un medicamento. Los montos pueden llevar separador de miles y hasta dos decimales. Si se menciona un medicamento concreto, el agente conserva la búsqueda de ese producto y su cantidad; no amplía la cotización al catálogo completo.

El intérprete separa la solicitud del nombre del medicamento y acepta artículos redundantes antes de la cantidad, por ejemplo `Realiza una cotización de un 10 cajas de Insulina NPH`, interpretado como diez unidades del producto Insulina NPH.

Ejemplos para el agente, resueltos con funciones controladas sin necesitar Ollama para estas formas explícitas:

- `¿Qué medicamentos debo comprar?`
- `Analiza la cobertura actual del inventario`.
- `Dame el precio de Loratadina`.
- `Cotiza 20 cajas de Loratadina y 10 cajas de Paracetamol`.
- `Cotiza el reabasto con presupuesto de $5000`.
- `Muéstrame el historial de cotizaciones`.
- `Muestra el historial de entradas de Loratadina`.

Las consultas anteriores conviven con las restricciones de dominio: no se publica prosa libre del modelo ni se ejecuta SQL generado por él. El historial de entradas es diferente del historial de ventas de la base de prueba.

Endpoints añadidos:

- `POST /api/zenit/sugerencias/actualizar`: calcula necesidades y sincroniza sugerencias.
- `POST /api/zenit/cotizaciones`: calcula y guarda una cotización.
- `GET /api/zenit/cotizaciones`: últimas treinta cotizaciones.
- `GET /api/zenit/cotizaciones/{id}`: detalle inmutable por folio interno.
- `POST /api/zenit/cotizaciones/{id}/decision`: aceptar (`aprobada`) o rechazar (`rechazada`) una cotización pendiente.
- `GET /api/zenit/estado`: incluye `analisis` y `analisis_reabasto` por medicamento.

## 4. Matriz de Errores Comunes y Soluciones

| Síntoma o Error | Causa Probable | Solución Inmediata |
|---|---|---|
| *"No se pudo conectar con la API local de ZENIT"* | El servidor FastAPI de `zenit_api.py` no está corriendo en el puerto 8000. | Ejecutar desde `OpenJarvis/`: `python -m uvicorn zenit_api:app --host 127.0.0.1 --port 8000`. |
| *"No se encontró el checkpoint TFT"* | No se ha ejecutado el entrenamiento inicial de la red. | Correr desde `OpenJarvis/`: `python -m modelo.entrenar_tft` para generar `modelo/zenith_tft.ckpt`. |
| *"Fallo en prueba de coincidencia CSV/SQLite"* | La base de datos `data/zenith.db` no existe o está desincronizada. | Regenerar el dataset ejecutando desde `OpenJarvis/`: `python data\generar_datos.py`. |
| *"ModuleNotFoundError: No module named 'openjarvis'" en pytest* | Pytest cargó `tests/conftest.py` heredado de OpenJarvis. | Ejecutar `python -m pytest -q --noconftest tests\zenit`. |
| *"La ejecución de scripts está deshabilitada"* en PowerShell | Política de ejecución de Windows bloquea `npm.ps1` / `Activate.ps1`. | Ejecutar `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` o usar `npm.cmd`. |
| *"Error de CORS en el navegador"* | La llamada web se hace fuera del proxy de Vite o del puerto correcto. | Acceder exclusivamente a través de `http://localhost:5173/zenit` y comprobar `vite.config.ts`. |
