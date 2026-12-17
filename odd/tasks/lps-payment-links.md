# LPS payment links in notice messages + daily encrypted DB backup

Locator: `odd/tasks/lps-payment-links.md` (Engram mirror: `odd/lps-payment-links/tasks`). Branch `feature/lps-payment-links` (from `develop`). Test version only, against the real database.
API evidence: Engram `integrations/lps-payment-link-api` (proved end-to-end 2026-12-16 with policy 8484065, nothing paid).

## Specs

- S1 (backup repo) "necesito que hagas un un repositorio en GitHub que sea privado y ahí vamos a ir dejando los backups de todos los proyectos" — private repo named "backups", folder per project; only SINIPRO for now ("Únicamente de momento lo vamos a hacer únicamente con el Cine Pro").
- S2 (backup schedule/content) "todos los días a las 00 horas se mande un backup a ese repositorio de GitHub" — "No solo de los datos, sino también de la estructura de la base de datos."
- S3 (backup security) "tiene que ser muy muy muy muy seguro en lo posible". Decision (user): encrypted with an age key pair, "Solo clave privada, sin frase": GitHub holds only the public key; the private key stays with the user.
- S4 (message UX) "que no aparezca abajo el mensaje, que se alargue todo. Que trate de ser. no sé, un mensaje copiado o algo así, con una animación bonita y ya está. O de última ver previsualización del mensaje y que no aparezca todo abajo el mensaje." Applies to "copiar mensaje" and to "avisar" ("cuando uno aprieta a avisar aparece de vuelta el mensaje").
- S5 (only La Perseverancia) "solamente a la perseverancia seguros" — "si es BBVA si es otro no hace falta poner buscar link de pago ni nada literalmente ni siquiera vamos a dar la opción de en el mensaje de link de pago a los otros mensajes".
- S6 (in-app options) "en vez de ir hasta la página de LPS y todo, lo que vamos a hacer es que directamente aparezca en nuestra página con los datos, cuántas cuotas queremos que pague, todo, y que genere el link dentro del mensaje." — "que diga investigando link de pago y que diga cuántos meses quiere [...] un mes tanta plata dos meses y haces la suma de tanta plata. 3 meses, tanta plata. O si hay una opción de que es contado: tanta plata."
- S7 (default and contado) "siempre queda marcado por defecto el primero" — contado / all-together must never be the first or default option.
- S8 (generation animation) "aparecería de vuelta como una lupita y diría generando link o extrayendo link y boom que aparezca el link de pago" — with Gesti "investigando con una lupa".
- S9 (error fallback) "si no se puede buscar por póliza y aparece un error, tendrá que salir un mensaje diciendo. parece que hay renovación de póliza, chequear en el sistema y poder copiar el mensaje igualmente".
- S10 (never mix policies) "es muy importante, muy, muy importante no mezclar, porque si llegamos a mezclar las pólizas. estamos muy muy muy en el horno legalmente". The server re-reads the policy from our DB and LPS fresh, verifies section + number match exactly, picks the cuotas itself (no client-supplied cuota data) and checks the total the user saw.
- S11 (link only) "la idea sería capturar el link únicamente" — never pay; link format `https://pago-poliza.lps.com.ar/ir-a-pagar/<token>`.

## Tasks

- T1 [S1-S3] Private repo `backups`, `sinipro/` folder, GitHub Action daily 03:00 UTC (00:00 ART), pg_dump schema + data, age-encrypted, RESTORE.md. Route: inline (other repo). Commit: —
- T2 [S5,S6,S7,S10,S11] Server module `payment-links`: LPS client, options + link routes, guards, tests. Route: inline. Commit: —
- T3 [S5,S6,S8,S9] Message builder: link line only for La Perseverancia, per-policy link filling. Route: inline. Commit: —
- T4 [S4,S6,S7,S8,S9] UI: compact copy UX (no inline full message, animated "copiado", optional preview), payment-link picker with Gesti magnifier animation in Avisar and Copiar flows. Route: inline. Commit: —

## Log

- L1 (user, verbatim, abridged only by the separate link message): "Bien, lo que vamos a realizar es una prueba. Esto va a estar únicamente, lo vamos a hacer únicamente en una versión de pruebas. Pero con la base de datos real. [...] primero vamos a hacer un backup de toda la base de datos. [...] necesito que hagas un un repositorio en GitHub que sea privado y ahí vamos a ir dejando los backups de todos los proyectos. Vamos a hacer un cron o algo así. en donde todos los días a las 00 horas se mande un backup a ese repositorio de GitHub con los datos de cada proyecto, por ejemplo una carpeta que se llame backup Cinipro [...] No solo de los datos, sino también de la estructura de la base de datos. [...] siempre y cuando se verifique bien la seguridad y que no se esté filtrando nada o sea tiene que ser muy muy muy muy seguro en lo posible. [...] uno cuando aprieta avisar o pone copiar mensaje, aparece todo el mensaje completo. [...] Tratemos de buscar algo en donde sea algo más visualmente lindo. [...] viste que en los mensajes tenemos una opción que dice link de mercado pago o link dos puntos y está el espacio vacío [...] lo que necesito que hagamos, es alguna automatización o algo. En donde se pueda sacar o extraer ese link y copiarlo en los mensajes. [...] cuando uno ponga copiar mensaje, que aparezca un botón de o una animación de obteniendo link, que sea bonita y visualmente linda, puede estar Gasti también así como investigando con una lupa [...] Hay que tener cuidado porque quizás que hay alguno que dice pagar de contado. [...] nunca va a dejar pagar el segundo mes si no pagaste el primer mes, entonces siempre queda marcado por defecto el primero. [...] no masivamente, hay que tener cuidado con eso [...] parece que hay renovación de póliza, chequear en el sistema y poder copiar el mensaje igualmente [...] muy, muy importante no mezclar [...]"
- L2 (user) link: https://pago-poliza.lps.com.ar/
- L3 (user) encryption: "Solo clave privada, sin frase"; test policies: "Elegí vos una de la base de datos [...] de la perseverancia [...] con automotores y con motos"; real link generation allowed: "no debes ni cobrar ni pagar ni nada. Solamente capturar el link de pago".
- L4 (user) "en vez de ir hasta la página de LPS [...] que directamente aparezca en nuestra página con los datos, cuántas cuotas queremos que pague, todo, y que genere el link dentro del mensaje."
- L5 (evidence) DB insurers: La Perseverancia | BBVA | ATM | ALLIANZ; Perseverancia active: automotores 155, motovehiculos 9. LPS search works server-side (CSRF from page). Sample 8398210 returned Contado 131216.08 + cuotas 1-3 of ~46.8k. One link generated for 8484065 cuota 3 → MP checkout $72.717, not paid.
