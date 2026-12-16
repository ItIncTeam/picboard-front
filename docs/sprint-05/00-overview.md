# Sprint 05: обзор

## Статус

**Frontend реализован, production-приёмка частичная (2026-12-16).** База frontend
`3e3292a`, backend dev `5e501af`. Состояние D1/D2/D3 и условия приёмки описаны в
[плане задач](./02-frontend-task-breakdown.md).

Готовы Public Post SSR/modal/cache/edit/delete, canonical Close/Delete fallback в профиль владельца
(D2.7 — FRONT-177, #191), Profile UI/grid, Me/session sync,
Edit Profile с Country/City и Avatar draft/crop/upload/replace/delete. Country/City используют
backend ID; сохранение отправляет пару ID/null только при изменении локации.
Public Profile рендерит профиль и первую страницу постов на сервере, используя один запрос для
страницы и metadata. После hydration профиль заполняет существующий Apollo cache и продолжает
пагинацию и polling. Новый baseline сбрасывает историю страниц.

В backend dev merged: Country/City #28, Avatar upload #27, updateProfile/новый Me #31,
setProfilePhoto #32, deleteProfilePhoto #34 и nullable Post.author #35.
Public User и frontend используют aboutMe вместо удалённого bio.
Nullable author/fallback/partial responses закрыты в D2.8 (FRONT-180).
Counters недоступны: временно показывать «—», без блокировки Profile SSR.
Ordering/cursors profilePosts реализованы. Live gateway подтвердил seed Country/City и чтение
публичных профиля и поста. Для приёмки authenticated flows нужна тестовая учётная запись.
Детали, источники и вопросы — в [контракте](./07-backend-contract.md).

## Цель

Реализовать редактирование профиля и аватара, публичный профиль с постами и публичную страницу
поста. Публичные страницы должны работать через SSR, а после hydration продолжать работу с
существующим Apollo Client без повторного начального запроса.

## Архитектура

- `/profile/[userId]` и `/posts/[postId]` доступны без авторизации и формируют свежие начальные
  данные на каждый HTTP-запрос через `cache: 'no-store'`.
- Сервер передаёт полные сериализуемые данные. Локальная клиентская граница записывает их в
  существующий Apollo Client; новый клиент или слой состояния не создаётся.
- Профиль загружается атомарно: пользователь и первая страница постов. Недоступные счётчики
  отображаются как «—» только в UI, не запрашиваются и не подменяются данными в Apollo.
  Обязательные данные проверяются; nullable author и допустимые partial responses — по решению 30.
- Пагинация и polling постов профиля остаются локальными. Публичная страница поста отображается из
  серверных данных и локального состояния.
- Переход к посту из Main или Profile открывает перехваченный маршрут в `@modal`. Прямой URL
  показывает самостоятельную страницу.
- Публичные посты кликабельны в Public Home, Main, Profile и других текущих лентах/сетках. Пост
  ведёт на `/posts/[postId]`, имя и аватар существующего автора — на `/profile/[authorId]`.
  При `author: null` нужен fallback без ссылки на несуществующего автора.
- Anonymous, authenticated non-owner и owner видят один публичный контент. `/me` добавляет только
  подтверждённые действия текущего пользователя и владельца; просмотр не требует авторизации.
- Edit Profile и Avatar — независимые возможности. Они используют существующие компоненты и не
  объединяются общей машиной состояний.

## Реализовано в backend dev (production rollout не подтверждён)

- `user(id)`, `profilePosts(input)` и `post(id)` доступны без авторизации.
- Отсутствующие user/post возвращают `null`; неизвестный userId для `profilePosts` возвращает
  пустую connection.
- `profilePosts` поддерживает cursor pagination, default `first = 8` и диапазон `1–8`.
- `User.avatar` nullable. Для `File.url` в dev расходятся `@Field()` и nullable `ResolveField`;
  точная nullability требует composed SDL. Signed URL служит только для отображения;
  исторически наблюдался TTL 900 секунд, текущий gateway не проверен. Timer/refresh-manager не добавляется.
- `PostEntity` содержит nullable author, ownerId, attachments, `createdAt` и `updatedAt`.
- `updateProfile` возвращает `Me`; Public User использует `aboutMe`, без приватных account fields.
- Avatar: `initiateUploadBatch` с AVATAR → PUT → `completeUpload` (READY) →
  `setProfilePhoto(fileId: ID!): User!`; удаление — `deleteProfilePhoto: Boolean!` без аргументов.
  После Avatar mutations отдельно синхронизируются Me/session и публичный User.
- Live gateway verification 2026-09-19 confirmed the separation: public `User`, private session
  `Me` and auth payload `UserOutput`. `feed.author` and `post.author` are public `User` values and
  expose nullable `avatar { id url }` without private account fields.
- Post attachments имеют signed display URL; наблюдаемый срок — 900 секунд.

## Оставшиеся зависимости и приёмка

- Реальные `publicationsCount`, `followersCount` и `followingCount` — будущая интеграция;
  временное UI «—» позволяет завершать SSR без них.
- Live sign-in/refresh, сохранение Edit Profile и полный upload/replace/delete Avatar с тестовым
  владельцем, включая проверку Me и Public User после записи.
- Live-приёмка сортировки createdAt DESC, id DESC и cursor semantics `profilePosts` на профиле
  с несколькими страницами постов.

### CLOSED: CRITICAL BACKEND / SECURITY

Anonymous `user(id)`, `feed.author` и `post.author` не должны раскрывать `email`,
`isConfirmed`, `confirmationCode`, `confirmationCodeExpDate` и другие приватные auth/account
fields. Live gateway verification 2026-09-19 confirmed that all three surfaces resolve to public
`User`; selecting these private fields is rejected during GraphQL validation.

Временные GraphQL fields/mutations, фиктивные числовые счётчики и имитация успеха запрещены.
UI «—» означает отсутствие данных, не ноль и не длину страницы.

## Решения продукта

Не входят в реализацию без отдельного подтверждения и готового backend-контракта:

- списки Followers и Following;
- Follow и Unfollow.

За пределами Sprint 05 остаются удаление подписчика, Send Message, comments, replies, likes и
engagement controls. Наличие этих элементов в Figma не расширяет объём спринта.

## Документы

- [Журнал решений](./01-decisions.md) — подтверждённые архитектурные решения.
- [План frontend-задач](./02-frontend-task-breakdown.md) — основной документ для выполнения.
- [Backend-контракт профиля](./07-backend-contract.md) — источник правды для D1.7/D1.8.
- [Style Guide](../style_guide_full.md), [Architecture](../architecture.md),
  [Layer Ownership](../layer-ownership.md), [App Router Roadmap](../app-router-roadmap.md) — общие
  правила проекта.

## Критерий production GO

Закрыть оставшиеся live-сценарии с тестовой учётной записью и данными для второй страницы.
Перечитывание Me перед Edit Profile submit остаётся открытым продуктовым решением.
