# Sign-in

**Status:** Agreed on 2026-12-27, and being built. Steps 1 to 6 of the build steps at the end are done. The image with the sign-in page is in [`keycloak/`](../keycloak), and it runs on `vyoh` since 2026-12-29, at `id.vyoh.gg`. The gate is in [`gate/`](../gate), and runs on both servers since 2026-12-30. Every project for `me` is behind it, and so is Grafana. The part for a project that signs people in by itself is built since the same day, and no project uses it yet: the deployer has to register one first, which is step 7.

One account works in every project, on both servers, and each project decides what a person may do there. Keycloak handles the accounts at `id.vyoh.gg`. A project only for the owner gets sign-in without any code. A project that has to know who someone is says `signIn: true` and uses `@vyoh/server/sign-in`.

How a project is made and deployed is in [`starter.md`](starter.md), and how its database is backed up in [`database.md`](database.md). The trials below ran on 2026-12-27 in containers on the laptop, with Keycloak 26.8.4 and Postgres 18.7. The scripts and the raw numbers are not in this repo.

## What is hard to change later

| What | Choice | Why | Rejected |
|---|---|---|---|
| Name of the realm | `vyoh` | It is in every address of the sign-in page and in every project's settings | `main` |
| Id that projects store | Keycloak's own user id, `sub` in a token | It never changes, also not with a new mail address, and came through a restore unchanged. One id in every project lets the console recognise a person | an id per project, with a list beside it |
| Roles | Keycloak knows one, `owner`. The rest is in the project's own database | A project changes its own rules without Keycloak | roles per project in Keycloak |
| Address that passkeys belong to | `id.vyoh.gg` | No other site under `vyoh.gg` can ask for the passkey | `vyoh.gg` |

A realm is a set of accounts with its own settings. A product that needs its own accounts and address later gets a second realm on the same Keycloak. Keycloak's built-in realm `master` is only for the program that brings in the settings.

A project stores the id as text, and never a name or a mail address as the key. Its code asks `@vyoh/server/sign-in` for the role and never reads a token itself, so a move of the role to another place in the token changes one package.

## What runs, and where

```mermaid
flowchart LR
  browser[browser] --> nginx
  subgraph first["vyoh"]
    nginx -->|id.vyoh.gg| keycloak[Keycloak] --> db[(its Postgres)]
    nginx -->|"projects for me: is this the owner?"| gate[the gate]
    nginx --> project[a project]
    settings["settings, after every start"] --> keycloak
    deployer -->|registers projects and both gates| keycloak
  end
  subgraph second["vyoh-argus"]
    nginx2[nginx] -->|"is this the owner?"| gate2[its own gate]
    nginx2 --> private["the console, Grafana"]
  end
  browser --> nginx2
  project & gate2 -->|"every hour: still signed in?"| nginx
```

Keycloak and its Postgres run from a Compose file in `infra`, called `platform_keycloak`. The gate has one of its own, `platform_gate`, which is the same on both servers. Their images are built and tested in `platform` and pinned by digest in `infra`, like the deployer. The other option was the standard image with our files in `infra`. Then nothing would test an update, and nobody would hear that there is one.

**Keycloak's image** holds the program, our sign-in page, the settings file and keycloak-config-cli, the tool that brings those settings in. The settings file is public, so it holds no secrets and no mail addresses.

**Memory.** Keycloak gets 256 MB of heap within a limit of 768 MB. Its documentation counts on 1250 MB, for 10,000 people who are signed in. In the trial it used 353 MB when idle and 435 MB at most during 240 sign-ins. More of them take more: with the image of step 1 it was 555 MB after 3,150 sign-ins, ten at a time, and it hardly grew any more by then. Docker can show up to 200 MB on top of that. Those are Keycloak's files, which the kernel remembers and lets go when there is no room. So an alarm has to look at `anon` in the container's `memory.stat`. `vyoh` had 5.6 GB available before Keycloak came, and 5.0 GB with it.

**One Keycloak, so no cluster.** Keycloak expects others of its kind by default. After it was killed, it waited for its former self and took 60 seconds to start. With the setting `cache=local` that was 4.5 seconds. The documentation calls that setting one for development and tests. What it gives up is sharing with a second Keycloak, and there is none. Sessions are in Postgres either way: someone who was signed in before a kill was still signed in after it. The setting only counts when Keycloak starts. In the build it is ignored without a word, so a test looks at how long a start after a kill takes.

**Its Postgres** has the image and the limits of a project's database, with 256 MB and 20 connections. Keycloak may open 10 connections and used 3. By default it may open 100.

- The volume has the label `gg.vyoh.database-of` with the value `keycloak`, and the database and its owner are both called `app`. The nightly backup finds a database by that label on its volume and expects that name. In the trial the platform's own backup code found it, dumped it in 0.1 seconds and tested the dump in 2.6 seconds, without a change.
- The empty database is made by a script in `infra`, with the same steps as the deployer's for a project, and not by the first start of the Postgres image. When that first start is cut off, the data can be wrong (see [`database.md`](database.md)). The script can be cut off and be done again.

**Only what sign-in needs is public.** Nginx lets through `/resources/` and, under `/realms/vyoh/`, the sign-in, the address where programs read Keycloak's details, its public keys, and the address for tokens and the hourly check. Everything else is a 404: `/admin`, the realm `master`, the pages where people manage their account, and the one where programs can register themselves. `/health` and `/metrics` are on a port that is not published. Six more are open: two for signing out, and four that the admin page asks for at the public address and stays empty without. A script in `infra` tries 138 addresses, ways of writing them and ports.

The gate on argus uses the last ones too, and asks over the internet. So the list is tried from argus as well.

**One address gets 5 visits a second** to the sign-in page, and nginx answers 429 above that. Keycloak remembers every visit for half an hour. In a trial, 95,000 visits from one address filled its memory in two and a half minutes, and a page then took half a minute. Many computers at once can still do that.

**The admin page** goes over ssh:

```sh
ssh -N -L 2200:127.0.0.1:2200 vyoh
```

It is then at `http://localhost:2200/admin/vyoh/console`, and the owner signs in there with their normal account. This worked in the engines of Chrome and Safari, with a password. A new passkey for a new device is asked for there too: Keycloak then wants it at the next sign-in. The admin page of the realm `master` does not work this way, because its sign-in is at the public address and closed there. A stolen session of the owner cannot reach the admin functions from outside, and what a project gets to see says only `owner`, also for someone with admin rights.

**`id.vyoh.gg`** needs no DNS record and no certificate of its own, because both exist for `*.vyoh.gg`. It gets an nginx entry in `infra`. When Keycloak does not answer, that entry shows a page that says so and names the way in for the owner.

## Settings from code

[`keycloak/settings.yaml`](../keycloak/settings.yaml) says how long someone stays signed in, that passkeys are on and belong to `id.vyoh.gg`, which look to use, that there is a role `owner`, and what the deployer may do. keycloak-config-cli reads it once after every start and then stops. On the server it runs in a container that waits for the next start of Keycloak, whoever caused it, and pulse tells when it keeps failing. It changes only what the file names. In the trial it set up an empty Keycloak in 3 seconds, and a second run left the registration of a project alone.

- By default the tool skips a file that it has seen before. A setting that was changed by hand then stayed, and a new secret did not get in. With `IMPORT_CACHE_ENABLED=false` both were put right.
- By default, anyone can offer a password at a public address of Keycloak without the sign-in page, through its own registration `admin-cli`. The file switches that off, because a second factor would not count there later.
- One change by hand is not put back: a role that someone adds to the scope `roles`, which decides what a token may say. One that was taken away does come back.
- Keycloak's own import only works when the realm is not there yet, so it cannot change a setting later.
- The real alternative was OpenTofu, whose part for Keycloak comes from the Keycloak project. It keeps a file with all it made, secrets included, that needs a safe place.
- The tool can lag behind Keycloak. Its newest release, of 2026-11-24, was made for 26.8.1 and worked with 26.8.4. The pipeline runs both together, so an update that does not fit stops there.
- In Keycloak "Full scope allowed" is switched off for every project, because that switch is deprecated and would put all of someone's rights in every token. The settings then put only the role `owner` in every token.

**Accounts are not settings.** Nobody can register. The owner makes an account with a command on the server: a first password that has to be changed, and the request to add a passkey. In the trial the first sign-in asked for both, in our own look, and then went on to the project.

**The secrets** are made on the server by one script and stay there: the password of the database, and the keys of the settings tool, the deployer and the two gates. The secret of the gate on argus is the only one that leaves `vyoh`: one command puts it there, and again after a restore with new secrets. Its cookie key and its emergency password are made on argus. The images are public and hold none of them.

## A new project

`"signIn": true` in `platform.jsonc` is all a project says. It goes the way of `database`: the build writes it in the image as the label `gg.vyoh.sign-in`, and the deployer reads it.

1. The deployer makes two secrets and keeps them in the project's folder on the server. One is for Keycloak. The other encrypts the project's own sessions, and Keycloak never hears it.
2. It registers the project at Keycloak as `project-<name>`, with the first secret and one address to come back to, `https://<address>/auth/callback`. The address comes from the server's list, so a project cannot pose as another.
3. The project gets `SIGN_IN_ISSUER`, `SIGN_IN_SECRET` and `SIGN_IN_COOKIE_KEY`.

Registering took 76 ms and changing it 20 ms. The other option was a pull request in `infra` for each project: a second place that has to agree with the project file, and another way to get the secret to the server.

- The deployer reaches Keycloak on the server's own loopback address, with a key that can read and change every registration in the realm, their secrets included. It could not read accounts or roles.
- The first part of the name keeps a project called `account` or `gate` away from a registration of Keycloak or of the platform itself.
- Every round, the deployer compares what is registered with what should be, and repairs it. Each question to Keycloak has a time limit of a few seconds, so a Keycloak that hangs does not hold up deploys. So a project that was registered after the last dump is there again a minute after a restore.
- When Keycloak is down, the first deploy of a project waits and is tried again every minute. A project that is registered already is deployed as usual.
- When a project goes away, its registration stays until someone removes it, like its database.

## In a project

**`@vyoh/server/sign-in`** is called right after `createServer`, like the database. It is built on `openid-client`, which does the exchange with Keycloak. A separate package was the other option. As a part of `@vyoh/server` it has the same version and the same updates, and who does not use it installs nothing extra.

It adds these addresses, in every project the same:

| Address | What it does |
|---|---|
| `/auth/sign-in?to=/some/page` | goes to `id.vyoh.gg` and comes back to that page |
| `/auth/callback` | where Keycloak sends the browser back to |
| `/auth/sign-out` | ends the session here and at Keycloak, without a change of page |
| `/auth/demo` | gives a visitor an hour of the role `demo`, when the project has a demo |
| `/auth/me` | says who is signed in: id, name and role |

**Every route under `/api` says who may use it:** anyone, someone who is signed in, or the owner. The server does not start when a route says nothing, so nobody opens one by forgetting. This begins with the call of `@vyoh/server/sign-in`. `platform verify` refuses a project whose file says `signIn` without that call, or the other way around.

**The page to return to** is worked out as a browser does it, and only its path is used. A first version looked at the first two characters. Browsers leave out a tab in an address, so `/<tab>/evil.example` would have gone to another site. With the repair, eight such addresses stayed in the project, in the engines of Chrome and Safari.

**Starting needs no Keycloak.** The project first talks to it when someone signs in, so a check container and `platform contract` work while it is away.

**The session** is the project's own, in a cookie that only the project can read and make. It holds the id, the name, the role and what is needed to ask Keycloak again. It took 1.1 kB. No database is needed, so a project without one can have sign-in, and a restart signs nobody out. It is encrypted with the project's second secret. With one secret for both, everyone who can read Keycloak, or a dump of it, could make a session as the owner. A new second secret signs everyone out of that project.

**Once an hour** the project asks Keycloak whether the session still exists, with the first request after that hour. This is how signing out everywhere, a role that was taken away and a removed account reach each project. In the trial, with a check every two seconds, each of these did.

- When Keycloak says no, the person is signed out.
- When it does not answer within a second, they stay signed in, and the project asks nobody for ten seconds. Without these limits a page waited 11 seconds.
- When the last answer is more than 24 hours old, only a new one counts. The project waits three seconds for it, and without one it treats the visitor as not signed in. It keeps the session, so they are in again as soon as Keycloak answers. Without this rule someone who was removed could go on for as long as Keycloak is kept busy.
- Two pages may ask at the same moment with the same key for a new session, so the settings leave Keycloak's rule off that such a key works once.
- Someone stays signed in for 30 days without a visit, and for 90 days at most. Keycloak keeps these limits. In the trial the project's own cookie had a fixed end after 30 days, so moving that end is not tried.

**Signing out** ends the session at Keycloak too, and the other projects follow within the hour. When Keycloak does not answer then, the page says that the other projects are still signed in.

**The demo** has nothing to do with Keycloak. The shared code refuses every request of a demo that could change something, so a project cannot forget it. What a visitor sees is up to the project. A shared demo account in Keycloak was the other option. Its password would be public, and anyone could lock it.

**Other sites under `vyoh.gg`** count as the same site for a browser, so it sends the cookie along with a request from there. The shared code therefore refuses a request that changes something unless the browser says that it comes from the project's own page. For an old browser it looks at the address of that page. This holds for a request that carries a session, so another project's program, which sends none, is not in the way. A WebSocket starts as a request that only reads, so the first project with one needs this check there too.

**In the page,** `@vyoh/server/sign-in/page` has `useUser()`, `signIn()`, `signOut()` and `startDemo()`. `signIn()` remembers how far the page was scrolled. What someone was writing is for the project to keep, as the trial did with two lines.

**On the laptop and in tests** there is no Keycloak. `/auth/sign-in` then shows a small page with a button for each role, and a test asks for a session with one line. An image does not have that page, and refuses to start without its secrets. `platform verify` starts the image with secrets that it makes for the run, and the tests make their own sessions with them. The real sign-in is tested once, in this repo's pipeline, with Keycloak and a small project.

## How the change of page feels

The browser goes to `id.vyoh.gg` and back. In the trial that looked like one site, and the owner chose it over a small window on top of the project. The window worked in the engines of Chrome and Safari. But phones, and browsers that block windows, need the change of page anyway, so there would be two ways to maintain.

| | Measured on the laptop |
|---|---|
| The sign-in page, first visit | 48 kB in 10 files, of which 34 are the font. Keycloak's own page: 336 kB in 15 |
| From the button to that page | 0.2 seconds, with 45 ms added to every request for the distance to the real server |
| From sending the password to being back | 0.25 seconds, with the same delay |
| Flash of white in dark mode | none: filmed in the engines of Chrome and Safari, and every frame stayed dark |
| Back in the project | the same address, the same place on the page within 20 pixels, and the text that was being written |
| With a passkey | nothing to type, 0.2 seconds without that delay |
| A second project, when already signed in | no page in between, 0.04 to 0.07 seconds without that delay |

**Our page needs no templates of our own.** Keycloak's plain theme `base` takes the names of its styles from a settings file. So ours is that file, a stylesheet, our texts and a short script. The script picks the look, keeps people signed in after the browser closes, and repairs what those pages lack for a screen reader and the keyboard. The documentation warns that own templates can need work at every update, and a page without them avoids most of that. Keycloakify, which makes such a theme in React, was not needed.

The styles come from `packages/ui` in `platform`, and the build of the image joins them in one file.

**The page takes on the look of the project that someone comes from.** A project without a look file there, and every private project behind a gate, gets the look of the platform's own pages, which the console has too. The name of the project stands above the form. A choice for light or dark that someone made in a project counts here as well. How this works, and what a look may contain, is in [`design-system.md`](design-system.md), under "Sign-in in the look of the project" and "Light and dark".

## Projects only for the owner

Nginx asks a small program, the gate, for each request whether it comes from the owner. The project needs no code and no `signIn`. It took the place of a password in nginx, one on each server.

The gate is oauth2-proxy, a ready-made program that is maintained. It used 14 MB, and added 0.2 ms to a request. The other option was a gate of our own on `@vyoh/server/sign-in`. That would keep the owner signed in while Keycloak is down, but our own code would be the only lock on everything private.

- It lets in only who has the role `owner`. Someone else with an account gets a 403, with a way to sign out.
- **Its cookie never reaches a project.** Each project has a cookie of its own at the gate, but the gate accepts it for every project. So a project that was taken over could open the others with it. Nginx takes the gate's cookies out of each request, also of one to a project that is open, because that can have been closed before. It takes out up to eight, and refuses a request that still has one. A browser has seven at most: the session, which can be cut in two, and five sign-ins that are under way, a limit in the gate's settings. A first version took out three, and with the real gate a request with three more got the real one through. The page for a refused request says to remove the site's cookies.
- Every request that changes something has to come from the project's own page, as above. Here nginx checks it.
- A script on the page that asks for data gets a 401, not a sign-in page.
- `/health` stays open.
- **`artifacts.vyoh.gg/api/with-key/` stays open too.** Claude sessions store and read artifacts there with a key, which that app checks itself. A program has no cookie and no page that it comes from, so this address is outside the gate and outside its rules on both. Three things of the entry in `infra` hold there: nginx decides on the address as it was sent, because 12 odd ones got past the password in a trial without that. Of the `Authorization` header only a key goes on to the app. And the limits on requests stay. `nginx/check-with-key` in `infra` tries all but the second from outside. Everywhere else it expects the answer of the gate.
- **Each server has its own gate,** with its own cookie key and its own emergency password, so nothing of one opens the other. One sign-in covers both: who is signed in already opens the console on argus without a page in between.
- **Grafana,** at `logs.vyoh.gg` on argus, is behind the gate too. The rules around the gate, such as taking its cookies out, are in the same files for its nginx entry and that of the projects. `logs.vyoh.gg/write/`, where the collectors send logs and numbers with a key, stays outside, and so does `logs.vyoh.gg/read/numbers`, where pulse asks for numbers with a key of its own.
- The server's list still decides which projects are behind the gate, and everything that does not say `users` is. Each server keeps its one nginx entry for all projects. In a copy of it, 19 kinds of request did what they should, also those that tried to go around the gate or came from another site. The copy had a stand-in for the gate. The real gate was tried behind an entry for one kind of project.
- The deployer on `vyoh` registers both gates, `gate-vyoh` and `gate-argus`, each with the address of every project for `me` on that server. `gate-argus` also gets `logs.vyoh.gg`, from a setting. It writes them from the whole list, once a round and in one place, because each project has a loop of its own there and two of them could overwrite each other. In the settings file they would be put back to an old list at every start. It compares every minute, and nothing waits for it. The deployer on argus registers nothing.
- Its hourly check gives the browser a new cookie, and nginx has to pass that on. Nginx can pass on one. A cookie of more than 4 kB is cut in two, which happened until "Full scope allowed" was off. It was 3.2 to 3.4 kB after that, so a test watches the size.
- **What a visitor sends must not count.** The gate believes no header that starts with `X-Forwarded-`, and no rule lets anything past its sign-in. With one such rule, for one file, and the header `X-Forwarded-Uri`, it let everybody in everywhere when those headers counted (tried). It would also take the emergency password in the header `Authorization`, at any address, so nginx keeps that one from it.
- Its image is built in `platform` too, so the update bot sees it. It holds our own look for its two pages, with the styles and the font in the page itself. The emergency password and the secrets are files on the server.

A project for `me` that also says `signIn` is behind the gate and signs in by itself after it.

## When Keycloak is down

| Who | What happens |
|---|---|
| Signed in to a project with `signIn` | Goes on when Keycloak confirmed it in the last 24 hours. Otherwise they count as signed out until it answers |
| Signed in to a project for `me` | Goes on until the next hourly check, and then needs the emergency password |
| Wants to sign in | Gets a page that says that sign-in is away. The demo works |
| The owner, at a project for `me` | `https://<address>/oauth2/sign_in` asks for the emergency password |

That page is always there, also when Keycloak works. So the emergency password is long and random. It works while Keycloak is down, also after a restart of the gate. Such a session has nothing that Keycloak can check, so it lasts until the next hourly check, and then the gate asks again. Whoever tries many gets a 429 after a few. nginx empties a form with a line end in it, because the gate writes the name in it in its log as it is, and somebody could add lines there.

**A Keycloak that takes a question and never answers** is worse for the gate than one that is away: it waits, without a limit of its own, for each session that has to be checked. So nginx stops waiting after 5 seconds, and shows a page that leads to the form with the password. It shows the same page when the gate itself is away.

**The console** has to work while `vyoh` is down, and Keycloak is away then too. The gate on argus has an emergency password of its own for that.

## Updates, backup and restore

**An update** is a pull request from the bot in `platform`, which waits for a person. The pipeline starts the new Keycloak on the data of the previous one, brings in the settings and signs in with a password. It finds the previous one in the history of the `Dockerfile`. A passkey that was made on the previous version has to work on the new one, in Chrome's engine. Then the page itself is tried in the engines of Chrome and Safari. After the merge the new digest goes into `infra` by hand, as with the deployer.

- Keycloak changes its database by itself at the first start. From 26.7.5 to 26.8.4, with a small database, sign-in was away for 7 seconds.
- Before every update a command makes a dump. The way back is that dump with the previous image. In the trial 26.7.5 also ran on the newer data, but nothing in the documentation that was read promises that.
- Keycloak brought out eleven versions between 9 July and 21 December 2026, some of them for security problems. So the bot matters here.

**A restore** is done by hand, with commands in the README of `infra`: stop Keycloak, restore the dump in an empty database, start it. `platform backup restore` only works for projects on the list. In the trial Keycloak was back 4 seconds after the restore, with the same accounts, ids and signing keys. The first real backup was restored in a copy on the day that Keycloak went live.

**On a new server** the restored database still has the old key of the settings tool, so the tool cannot sign in with the new one. A command of Keycloak, `bootstrap-admin service`, makes a second key before the start. With that one the old key gets the new secret, and the second one is removed again. After that the settings and the deployer put the other new secrets in. This was done in the trial. The old secret worked until it was replaced, which matters when the old server was broken into.

**A dump of Keycloak opens more than one of a project.** It holds the keys with which Keycloak signs, and the secret of every project for Keycloak. With those, someone can pose as Keycloak towards a project. On the server only root can read it, and what leaves the server is encrypted. After a leak, new keys and secrets are made, and everyone signs in again.

## What can go wrong

| What | What stops it |
|---|---|
| Someone types wrong passwords for the owner's name | Two within a second lock the password for a minute. A passkey still works during that lock, so the owner uses one |
| The owner's password is guessed or stolen | It is long and random. A second factor for the password comes with the first users from outside |
| All passkeys are lost | The password. When that is lost too, a command on the server makes a new one |
| A project's secret for Keycloak leaks | It is only good together with that project's address, and makes no sessions. The deployer replaces it |
| Another site sends someone here with one project in the address and another in a form | A page with a form shows the name and the look of a project only when both are the same. An error has no form, and asks for nothing |
| A device is lost | Ending the session at Keycloak reaches every project within an hour. A new key for the sessions of both gates closes all projects for `me` at once, also for a session that came in with the emergency password |
| A project is taken over | It has its own sessions only, and nothing in them opens another project or the admin page |
| The deployer's key leaks | Whoever has it can read the projects' secrets for Keycloak and point a sign-in to another address. It is on the server only, where the deployer has root rights already. It can also change the registrations that are Keycloak's own, such as letting `admin-cli` take a password again, and make a project's tokens name all of someone's rights. Bringing in the settings puts back the first. It cannot put a role in a token that the person does not have: Keycloak refused each rule for that, for a project, a gate and the scope `roles` (tried with 26.8.4). So it does not open the gate |
| Keycloak's settings are changed by hand | The next start puts back what is in the file, because the tool never skips it. What the file does not name stays changed |
| An update breaks our page | The pipeline signs in on it before the update can reach the server |
| Keycloak runs out of memory | Docker stops it and starts it again. Sessions are in Postgres. Pulse watches it |
| The gate stops | Every project for `me` on that server is closed, not open. Docker starts it again |
| argus is broken into | Whoever did it has the secret and the password of its gate, which are only good for the addresses on argus |

## Build steps

Each step fits one session. What goes to the server or to `infra` waits for a yes from the owner. After step 5, projects for `me` have sign-in without any code. Steps 6 to 9 bring sign-in inside a project. All nine are built one after the other, so that a new idea finds everything ready.

1. **Keycloak's image.** Done on 2026-12-27, with Keycloak 26.8.4 and version 6.6.0 of the tool, which were the newest. In `keycloak/` of `platform`: the Dockerfile, the settings with the tool, and a test with a database. The settings name our look from step 2 on. Done when the pipeline sets it up from nothing, a setting that was changed by hand is put right by the next run, and a Keycloak that was killed answers within 20 seconds. The accounts of the previous version still sign in; the first time that is 26.7.5. The image is uploaded.

   - In the pipeline, which has the server's kind of processor, a first start took 21 and 33 seconds in two runs, one after a kill 9 and 13, and the update from 26.7.5 12 and 18. Another Keycloak was starting beside it. On the laptop it was 8 to 11, 4 to 8 and 5 to 9.
   - The job takes about two minutes, and two and a half after a merge. It runs beside others of five.
   - The image is `ghcr.io/sergeantjonas/platform-keycloak`, and can be read without a sign-in, as the server does.
   - Whoever was signed in stays signed in after a kill, and after the update from 26.7.5.
   - The tool stops when a secret is empty, and Keycloak does not start without the key of the tool. No secret of a run is in a log.
2. **The sign-in page.** Done on 2026-12-27. The theme, and its tests. Done when a first sign-in, a wrong password, an expired page and an error pass at phone and desktop size, in light and dark, in the engines of Chrome and Safari, without errors that axe can find. The passkey is tested in the engine of Chrome only, because the test tool has no stand-in for one in the other. It comes after steps 1 and 2 of the design system, and brings the look of the platform's own pages, the scripts and the folder `keycloak/looks/`. Done when also:
   - A second look, used only in the tests, holds on every page, with a passkey too. An unknown project gets the platform's look, and a choice for light or dark in the cookie counts.
   - A first visit in the platform's look is at most 55 kB compressed, with the font, and the text does not move when that arrives.
   - A browser that does not know `light-dark()` shows the light values, tried by giving that function another name in the test.
   - The part that reads and writes a copied look refuses every attempt from the review of the design system (see "Sign-in in the look of the project" in [`design-system.md`](design-system.md)), and a look with more than 60 kB of fonts. The pipeline refuses a look that makes an error or a button invisible.
   - The settings of the realm let the browser load styles, fonts, pictures and connections only from `id.vyoh.gg`. A look that tries to load something from elsewhere is stopped, and signing in still works.
   - The job takes about four minutes with the browsers, and four and a half after a merge. The longest of the others takes about five.
   - A first visit is 47.8 kB in 10 files. The owner looked at every page, and signed in with a passkey on the laptop.
   - The rule for the browser holds for Keycloak's admin page too. That one has another address and asks for its tokens at the public one, so `id.vyoh.gg` is in the rule by name. Without that the admin page did not open.
   - The page where people manage their own account does not work with these settings, with or without that rule. It comes with the first users from outside.
3. **Keycloak on the server.** Done on 2026-12-29. The Compose file, the script for the secrets, the nginx entry and the README, in `infra`. Compose runs the settings only when someone calls it, so a container that waits brings them in after every start of Keycloak. Done when the owner signs in at `id.vyoh.gg` with a passkey, in Safari too, and opens the admin page over ssh. A setting that was changed by hand is put back after a restart of the server. A list of addresses that have to be closed is closed, and what the gate on argus needs is open, both tried from argus too. The nightly backup names `keycloak`, and its dump is restored in a copy with other secrets. The backup shows in the console by itself. Pulse watches `id.vyoh.gg`, as one more address in its code, and the status page does not show it. The page of nginx for when Keycloak is down has the colours in itself, and a font of the system.

   - **The owner signed in** in Safari with a passkey, and later with the passkey alone, on the laptop and on the phone. The admin page opened over ssh, on the laptop. All 138 addresses were right from the laptop and from argus.
   - **A start** took 5.7 seconds. After a restart of Keycloak it answered again after 10 seconds, and a setting changed by hand was back 3 seconds later.
   - **Memory:** Keycloak had 479 MB of its own after the first sign-ins, and 491 at most. The settings tool took 156 MB of its 256.
   - **The backup** is 256 kB. Restored in a throwaway machine on the laptop, with other secrets, it gave the same account id, password, passkey and signing keys. Pulse's report of that backup names `keycloak`, and the console reads that report. The page itself was not looked at.
   - **The restart of the whole server** was tried on the laptop only. On `vyoh` only Keycloak was restarted, and the other waits for the next one that is needed.
   - **The page for when Keycloak is away** named the owner's way in only from step 5 on. The secrets of both gates came then too.
4. **The gate, in `platform`.** Done on 2026-12-29. Its image with our look, and the deployer that registers both gates. Done when the tests cover Keycloak that is away, a restored Keycloak without the registration, a list that changes, a project that moves to the other server, a deployer for argus that registers nothing, two projects that are added at once, a Keycloak that hangs, and a deployer that is stopped in between. Its pages use the look of the platform's own pages.

   - **The gate can send a font file, and does not.** It takes a rule that lets the file past the sign-in, and that is not worth it (see "Projects only for the owner"). The font is in the page, which is 75 kB with everything in it, and is only seen when something is wrong.
   - **The image** is `ghcr.io/sergeantjonas/platform-gate`, with oauth2-proxy 7.15.6. What nginx has to do around it is in its [`README.md`](../gate/README.md).
   - **It asks Keycloak only for the token and the public keys,** so the address for more about a person stays closed. The session is one cookie of less than 4 kB.
   - **When Keycloak says no,** a session ends at the next check, and so does one of who lost the role. When Keycloak cannot be reached then, the session ends too, because the token of the last check is good for five minutes.
   - **The tests** sign in through both gates with a real Keycloak and the registration that the deployer made. The pages are looked at in the engines of Chrome and Safari, at two sizes, in light and dark, and axe finds nothing.
   - **The bot** proposes a new version at once and not after three days, because quay.io does not say when one came out.
5. **The gate on both servers.** Done on 2026-12-30. The new deployer with its keys, the secrets of both gates, the gates, the file with their rules and the nginx entries, in `infra`. All of it runs in a copy on the laptop first: the real entry with the real gate, starting from the entry of the trials. Done when a throwaway project for `me` opens with a passkey and somebody else gets a 403. The 19 requests of the trial do there what they should, against `logs.vyoh.gg` too, and `/api/with-key/` of `artifacts` stays open for who has a key, and so does a session of more than an hour. The emergency password works while Keycloak is stopped. With `vyoh` unreachable, the one of argus opens the console, also after a restart of its gate. Then the nginx password goes, on both servers. Done when also a choice for light or dark in the console holds on the sign-in page, tried in Safari itself.

   - **In the copy** of both servers, 332 requests did what they should, at a project on each, at Grafana and at an open project. So did a stopped Keycloak, one that hangs, a stopped gate, `vyoh` switched off, a restart of both, and the way back.
   - **On the servers** the owner opened the console, Grafana and `artifacts` with one passkey. A second account got "Only for the owner". Both emergency passwords worked while Keycloak was stopped, after a restart of each gate.
   - **A project that goes behind the gate** needs nothing by hand. `argus-trial` was closed 30 seconds after the merge in the list, and registered at Keycloak after 81.
   - **It costs** 0.1 to 0.2 ms per request behind the gate and 0.04 ms for an open project, measured on the laptop. The gate uses 6 to 11 MB on the servers.
   - **`nginx/check-gate`** in `infra` looks from outside whether everything is closed, with 89 requests. It is for after every change to nginx or the gate.
   - **After more than an hour** both gates renewed the owner's session, without a new sign-in.
   - **Light and dark** hold in Safari. In a private window each tab has cookies of its own, so a choice for light or dark only holds in the same tab.
6. **`@vyoh/server/sign-in`,** with the part for the page. Done on 2026-12-30, and in the first release after that. Done when its tests cover, against a real Keycloak: a session that ended, a role that was taken away, and an outage of ten seconds, for a session that was just confirmed and for one of two days old. They also cover a session made without the second secret, a request from another site and one from a program, a demo that writes, a route without a rule, and the eight addresses to return to.

   - **In an outage** a page waits 1.0 seconds when the last answer is an hour old, and 3.0 when it is two days old, and the next one waits for nothing. Who was just confirmed notices nothing. The session of two days old counts as nobody, keeps its cookie, and is in again by itself.
   - **The session** is 1.1 kB. Its end moves: each hourly check makes it 30 days again.
   - **A registration that is gone** at Keycloak, or has another secret, counts as no answer. So it signs nobody out within the day.
   - **The project does not ask Keycloak for its addresses,** as the gate does not. They are written out, so the hourly check is one question within its second, and a start of the project needs nothing.
   - **Back on the page** after signing in, the place is the same within 20 pixels, also when the content comes later. Tried in the engines of Chrome and Safari.
   - **A project without it** has no new dependency. `openid-client` and `react` are optional, and a test runs the server without them.
   - **The tests** are in `packages/server/tests/sign-in`. The project in them runs as on the server, finds Keycloak at `https://id.vyoh.gg`, and takes under a minute with Keycloak's start.
7. **The deployer registers projects.** The label, the two secrets and the comparing every round. The deployer on argus refuses a version with `signIn` and says why, until a project there needs it. Done when the tests cover a first deploy while Keycloak is away, a lost secret, a changed address, a restored Keycloak without the registration, and a deployer that is stopped in between. The new deployer goes to both servers.
8. **`@vyoh/platform`, the template and `create`.** The field, the label, the page for the laptop, also in Safari's engine without https, sessions for tests, and the image test. Then the packages are released. Done when this repo's pipeline makes and checks a project with sign-in, and one without it installs nothing new. A command fetches the look of a project, puts the checked copy in `keycloak/looks/` and opens the change. Done when also a trial project shows its own look at sign-in.
9. **The proof.** Two throwaway projects with `signIn` on the server. Done when signing out in one reaches the other within the hour, and Keycloak and its database are stopped and killed while someone is signed in. Keycloak goes from the previous version to the newest, and back with a dump.

Steps 3 to 5 came right after step 11 of pulse ([`pulse.md`](pulse.md)) and before Engram moves, because there were projects for `me` already and they shared a password. Steps 6 to 9 come after the moves of Engram and vyoh.gg, or sooner when something has to be shared. The updates that arrive as pull requests change the same packages and template as step 8, and their bot proposes new versions of the gate, of Keycloak and of the tool. The version of Keycloak's Postgres is in `infra` and follows the one in the deployer by hand.

`starter.md` changes with the steps: "The project file", "The packages", "The deploy" with Nginx, `launch`, and "Later". `database.md` says that the backups find Keycloak by its label, which stays right. The plan for updates gets a row for the gate.

## Later

| What | When |
|---|---|
| Registering, a forgotten password, removing an account, and the mail server that they need | the first project with users from outside |
| A second factor for the password, and the pages where people manage their own account | the same |
| Signing in with GitHub | when someone asks for it: it is one more outside service |
| A realm of its own for a product | the first product that needs its own accounts |
| Projects that sign in to each other | the first project that uses another's data |
| The sign-ins of vyoh.gg and Engram, each with its look file | after the proof in step 9. Both first move onto the platform with the sign-in that they have, and then change in a step of their own: steps 23 and 24 of the plan for that move, which is not in this repo yet (`draft-folding-in.md` in the notes) |
| The sign-in page in more languages | the first project in another language |
