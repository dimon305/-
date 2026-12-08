# GameShelf

Русскоязычный каталог пользовательских игр. Интерфейс адаптирован для мобильных экранов. В проекте есть поиск, фильтры, регистрация/вход через Supabase Auth, каталог опубликованных игр и форма загрузки.

## Текущий статус

Фронтенд и SQL-схема добавлены. Для полноценной публикации нужно подключить Supabase и Cloudflare R2, развернуть Worker и добавить секреты в его настройки. До этого вход и загрузка файлов не будут работать. Бесплатные тарифы имеют ограничения; R2 Free не означает неограниченное хранение.

## 1. Supabase

1. Создай проект на https://supabase.com/.
2. Открой SQL Editor и выполни содержимое `supabase/schema.sql`.
3. В Project Settings → API скопируй Project URL и anon/public key.
4. Скопируй `config.example.js` в `config.js`, впиши URL и anon key. В `uploadApiUrl` укажи адрес Worker после деплоя.
5. В Authentication настрой разрешённые URL сайта и подтверждение email.

Публичный anon key допустим во фронтенде только вместе с включённым RLS. Не помещай service_role key в браузер или GitHub.

## 2. Cloudflare R2

1. Создай R2 bucket.
2. Создай R2 API token с правами Object Read & Write только для этого bucket.
3. Сохрани Account ID, Access Key ID и Secret Access Key.
4. Для показа обложек настрой публичный custom domain или отдельный безопасный endpoint. Заполни `PUBLIC_R2_BASE_URL` только если домен действительно подключён.
5. Для скачивания игровых файлов в production добавь отдельный авторизованный endpoint, который выдаёт короткоживущие signed GET URL. Не открывай весь bucket публично.

## 3. Worker

Установи Wrangler и выполни из каталога `worker`:

```bash
npm install -g wrangler
wrangler login
wrangler secret put SUPABASE_URL
wrangler secret put SUPABASE_ANON_KEY
wrangler secret put R2_ACCOUNT_ID
wrangler secret put R2_ACCESS_KEY_ID
wrangler secret put R2_SECRET_ACCESS_KEY
wrangler secret put R2_BUCKET
wrangler deploy
```

При необходимости добавь переменную `PUBLIC_R2_BASE_URL` через Cloudflare Dashboard → Worker → Settings → Variables.

Worker проверяет Supabase access token и ограничивает размер файла 500 МБ и список расширений. Он выдаёт короткоживущий URL для прямой загрузки в R2, чтобы файл не проходил через Worker. Для больших файлов браузер отправляет файл напрямую в R2.

## 4. Публикация сайта

Можно подключить репозиторий к Cloudflare Pages и выбрать корневую папку проекта. Build command не нужен, output directory — `/`. Добавь `config.js` через приватную настройку сборки/секретов или создай его локально перед деплоем. Не коммить реальные ключи.

## Безопасность и ограничения

- APK, EXE, ZIP и HTML не запускаются на сервере.
- Не размещай исполняемые пользовательские HTML-игры на том же origin, что и аккаунты. Для запуска браузерных игр нужен отдельный изолированный домен, iframe sandbox и CSP.
- В текущем MVP реализована инициализация загрузки, но нет завершённого UX скачивания/удаления/редактирования, модерации, жалоб, антивирусной проверки и полноценного multipart-resumable upload. Не считай сервис готовым к публичному запуску, пока эти части не добавлены и не протестированы.
- Одиночная загрузка 500 МБ зависит от лимитов браузера, сети и R2. Для нестабильных соединений нужен multipart/resumable upload.
- Настрой CORS бакета так, чтобы разрешить PUT только с домена сайта, если используешь прямые signed URLs.
