# Nicole Organizada

Organizador personal para el iPhone y el ordenador:

- **Tareas** de Trabajo, Deporte y Ocio. Puedes crear más categorías y elegir su color. Cada tarea puede tener prioridad, subtareas, repeticiones (por ejemplo, lunes, miércoles y viernes) y un aviso en el móvil.
- **Doge:** al completar una tarea sale el Doge a dar la enhorabuena.
- **Vistas:** Hoy (el día en bloques, más altos cuanto más duran), Calendario (la semana en cintas, mes y día), Tablero (en Más: Pendiente / En curso / Hecho) y Por categoría, además de estadísticas.
- **Mis hábitos** (en Hoy y en Más): cuántos días por semana quieres cumplir cada uno, una cuadrícula para marcarlos (son de todas las semanas, o de una sola si lo eliges), el avance de la semana y por categoría, y tu energía de cada día.
- **Buscador:** la lupa de arriba busca en tareas, eventos y movimientos, sin contar tildes ni mayúsculas.
- **Color de la app:** ocho combinaciones para elegir en Más → Ajustes (se guarda en cada dispositivo).
- **Calendarios:** se sincroniza en los dos sentidos con **Google Calendar** y con el **Calendario de Apple (iCloud)**. Tus eventos aparecen junto a tus tareas y las tareas con fecha aparecen en esos calendarios. Si mueves o renombras la tarea en Google o en el iPhone, el cambio también llega a la app. Desde la app también puedes crear, mover y borrar eventos de Google o iCloud.
- **Ahorro:** varias cuentas con traspasos entre ellas, gastos e ingresos, presupuesto mensual por categoría (con aviso al llegar al 80 % y al pasarte), objetivos de ahorro, gastos e ingresos fijos que se apuntan solos y salen en el calendario, y gráficas mensuales y anuales.
- Se usa como app desde la pantalla de inicio del iPhone (PWA), con notificaciones push.

Funciona con Node.js + Express y una base de datos SQLite (`node:sqlite`, no hay que compilar nada). Todos los datos se guardan en tu servidor.

## Instalar con Docker

1. Descarga [`docker-compose.yml`](docker-compose.yml) en una carpeta del servidor.
2. Rellena `PUBLIC_URL` con la dirección https de tu dominio (por ejemplo `https://nicole.tudominio.com`).
3. Ejecuta:
   ```bash
   docker compose up -d
   docker logs nicole-organizada
   ```
4. En el registro aparece un **código de 6 cifras**. Abre la app y crea tu contraseña con ese código. El código sirve para que nadie más pueda "reclamar" la app si la abre antes que tú.

La imagen se publica sola en `ghcr.io/rustyfatdog/organizador` con cada cambio (amd64 y arm64).

### Proxy inverso (tu dominio)

Redirige tu dominio al puerto `3001` del servidor. Ten en cuenta dos cosas:

- La app usa *Server-Sent Events* (`/api/events`) para actualizarse sola, así que el proxy no debe guardar esas respuestas en búfer.
- Hay que pasar las cabeceras `Host` y `X-Forwarded-*`.

Ejemplo con **Nginx**:

```nginx
location / {
    proxy_pass http://127.0.0.1:3001;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_read_timeout 1h;
}
```

Con **Caddy** basta con `reverse_proxy 127.0.0.1:3001`.

Si el proxy no está en la misma máquina ni en la red local del contenedor, añade `TRUST_PROXY` con su IP.

## En el iPhone

1. Abre tu dirección `https://…` en **Safari** y entra con tu contraseña.
2. Pulsa Compartir → **Añadir a pantalla de inicio**.
3. Abre la app desde el icono y ve a **Más → Ajustes → Activar avisos**. iOS solo permite notificaciones a las apps añadidas a la pantalla de inicio.

## Organizar tareas con ChatGPT

Funciona también con la **versión gratuita** de ChatGPT.

**Configuración (solo una vez).** En la app, ve a **Hoy → Organizar mis tareas con ChatGPT**, pulsa **Copiar instrucciones** y pégalas en ChatGPT en uno de estos dos sitios:
- **Proyecto** (recomendado): crea un proyecto "Nicole Organizada" y pega las instrucciones en sus *Instrucciones*. Solo afectan a los chats de ese proyecto.
- **Personalización**: pégalas en las instrucciones personalizadas de ChatGPT. Se aplican en cualquier chat cuyo mensaje empiece por "Tareas:".

Las instrucciones no llevan una fecha fija: ChatGPT usa siempre la fecha real. Si cambias tus categorías, la app te avisa para que las vuelvas a copiar.

**Uso diario:**
1. Cuéntale tus tareas a ChatGPT, escribiendo o por voz, dentro del proyecto (o empezando por "Tareas:"). Te las devuelve organizadas.
2. Pulsa **Copiar** en su bloque de código, vuelve a la app y pulsa **Pegar del portapapeles**.
3. Revisa las tareas y pulsa **Añadir**. Las que tienen fecha también llegan a tu calendario.

## Conectar el Calendario de Apple (iCloud)

1. En <https://account.apple.com> ve a **Inicio de sesión y seguridad → Contraseñas específicas de app** y genera una (por ejemplo, con el nombre "Nicole").
2. En la app, ve a **Más → Ajustes → Conectar iCloud** y escribe tu Apple ID y esa contraseña. No uses la contraseña normal de tu Apple ID.

## Conectar Google Calendar

Google pide que cada app tenga su propio "ID de cliente". Es gratis y solo hay que configurarlo una vez:

1. Entra en <https://console.cloud.google.com/> y crea un proyecto (por ejemplo, "Nicole Organizada").
2. Ve a **APIs y servicios → Biblioteca**, busca **Google Calendar API** y pulsa **Habilitar**.
3. Ve a **Pantalla de consentimiento de OAuth** (o "Google Auth Platform"):
   - Tipo **Externo**, con el nombre de la app y tu correo.
   - En **Público**, pulsa **Publicar app** para pasarla a "En producción". **Es importante:** mientras está "En pruebas", Google desconecta el calendario cada 7 días. Al ser una app que solo usas tú, no hace falta verificarla. Al conectar, verás un aviso de "app no verificada": pulsa *Configuración avanzada → Ir a Nicole Organizada*.
4. Ve a **Credenciales → Crear credenciales → ID de cliente de OAuth**:
   - Tipo: **Aplicación web**.
   - En **URI de redirección autorizados**, pon `https://nicole.tudominio.com/api/calendars/google/callback` (con tu `PUBLIC_URL`).
5. Copia el **ID de cliente** y el **secreto** en `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET` del `docker-compose.yml` y ejecuta `docker compose up -d`.
6. En la app, ve a **Más → Ajustes → Conectar Google Calendar**.

### Cómo funciona la sincronización

- Cada 5 minutos (`SYNC_MINUTES`), y al pulsar **Sincronizar ahora**, se leen los calendarios que tengas marcados como visibles. Se leen los eventos desde 90 días atrás hasta 400 días adelante.
- En **"Enviar las tareas con fecha a"** eliges el calendario donde se crean las tareas. También puedes elegir un calendario distinto para cada categoría (por ejemplo, Trabajo → Google del trabajo).
- Si borras desde Google o desde el iPhone el evento de una tarea, la tarea no se borra: se queda solo en la app.
- Los eventos que se repiten y vienen de Google o iCloud solo se pueden cambiar desde allí. En la app se ven, pero no se pueden mover.

## Avisos

- **Tareas:** con la antelación que elijas. Las tareas sin hora avisan a las `REMINDER_HOUR` (09:00).
- **Gastos e ingresos fijos:** avisan el día del pago a las `REMINDER_HOUR`.
- **Resumen de la mañana:** un aviso con las tareas, los eventos y los pagos del día. Llega a las 08:00; en **Ajustes** cambias la hora o lo quitas. Los días sin nada no llega.
- **Presupuestos:** avisan al llegar al 80 % y al pasarte del límite.

## Probar en Windows

```powershell
winget install OpenJS.NodeJS.LTS
```

Después, haz doble clic en `iniciar.bat` (o ejecuta `npm install` y `npm start`) y abre <http://localhost:3000>. Para probar las notificaciones hace falta https; en `localhost` también funcionan.

Para ejecutar las pruebas automáticas:

```powershell
npm test
```

## Copias de seguridad

Todo está en el volumen `nicole-data` (archivo `nicole.db`), incluidos los accesos a tus calendarios: guárdalo en un lugar seguro. Para hacer una copia con la app en marcha:

```bash
docker exec nicole-organizada node -e "new (require('node:sqlite').DatabaseSync)('/data/nicole.db').exec(\"VACUUM INTO '/data/copia.db'\")"
docker cp nicole-organizada:/data/copia.db ./nicole-copia.db
```
