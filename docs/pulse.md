# Pulse and the console

**Status:** Agreed on 2026-12-27, and being built. Steps 1 to 14 of the build steps at the end are done. `vyoh` opens the secrets of projects since that day, and its deployer takes only its own projects from the list. The packages know secrets from version 0.5.0 on, and servers from 0.6.0. Since 0.7.1 they can take over a contract. `vyoh-argus` answers on the web since 2026-12-28, and runs projects since that day too. The first one there, `argus-trial`, is a throwaway project with a database and a secret, and stays for the trials that are left. Pulse is live at `pulse.vyoh.gg` since 2026-12-28 and tells the owner on Discord. The deployers of both servers report to it since that day, and the one on `vyoh` tells the owner when pulse cannot. The nightly backups of both and the drill on the laptop report since that day too. Pulse checks the sites itself since 2026-12-29, and `status.vyoh.gg` shows what it finds. The logs and numbers of both servers are at `logs.vyoh.gg` since that day too. The copies on argus, the system updates of both servers and the update bot report since 2026-12-29. The rest follows in steps 15 and 16. Its code is in [`pulse`](https://github.com/sergeantjonas/pulse).

Every deploy, backup and server tells pulse what happened, and by when it will report again. When something fails or stays away, pulse sends one message to Discord, which changes to "solved" by itself. It replaces `notify.vyoh.gg`, which only passes on messages. The console shows the owner what runs where and what needs them. Both are projects on the second server, `vyoh-argus`. Grafana shows the logs and numbers of both servers there. Until 2026-12-28 pulse was called the hub and the console the devhub, so older pull requests and notes use those names.

How a project is made and deployed is in [`starter.md`](starter.md), and how databases are backed up in [`database.md`](database.md). The plan for updates is in [`updates.md`](updates.md), and the one for sign-in in [`sign-in.md`](sign-in.md). The update bot comes from the first. The gate, a program that lets only the owner through to private projects, comes from the second. The plan for the move of Engram and vyoh.gg onto the platform is not in this repo yet (`draft-folding-in.md` in the notes), and is called "the move" below. The trials ran on 2026-12-27 in containers on the laptop. The raw numbers and the sources are not in this repo.

## What runs, and where

```mermaid
flowchart LR
  subgraph first["vyoh"]
    d1[deployer] & b1[nightly backups] & u1[system updates]
    c1[collector]
  end
  subgraph second["vyoh-argus"]
    pulse[pulse] --> db[(its Postgres)]
    console[console] -->|asks| pulse
    d2[deployer] & b2[nightly backups] & u2["copies, system updates"]
    c2[collector]
    logs["VictoriaLogs, Prometheus"] --> grafana[Grafana]
  end
  d1 & b1 & u1 -->|facts| pulse
  d2 & b2 & u2 -->|facts| pulse
  bot[update bot on GitHub] -->|facts| pulse
  c1 & c2 --> logs
  pulse -->|is it up?| sites[every site]
  pulse --> discord[Discord]
  pulse & d1 -->|ping| outside[healthchecks.io]
  page[status.vyoh.gg on GitHub Pages] -->|reads| pulse
```

| What | Address | Who may in |
|---|---|---|
| pulse | `pulse.vyoh.gg` | senders and the console, each with a key of its own; the data of the status page is open |
| console | `console.vyoh.gg` | the owner, through [the gate](sign-in.md#projects-only-for-the-owner) |
| Grafana | `logs.vyoh.gg` | the same; the collectors write to the stores behind it with a key |

**Two projects,** because nginx decides per address who may in. It takes every key away from a request to a project behind the gate, so a sender could not reach pulse there. Pulse also has to go on when the console is down.

**Memory.** argus had 7.3 GB available on 2026-12-27. All of this together needs about 1.2 GB, added up from the trial and from what the same programs use on `vyoh`.

## A project on the second server

The list in `infra` stays one file. An entry can say `"server": "vyoh-argus"`, and without that the project is on `vyoh`. Each deployer reads the whole list and takes only its own projects. Names, addresses and ports may be there once, over both servers. A project with several containers has `ports`, with a port for each, in the place of `port`. Its address may be `vyoh.gg` itself. Both are for vyoh.gg, which comes with the move. The other option was a list per server, where nothing would notice the same name in both.

- **An older deployer ignores a field that it does not know,** and the one from step 1 would start a project of argus on `vyoh`. So `vyoh` got the new deployer and the new script for nginx before the list has a `server` or `ports`. The new one refuses a list with a field that it does not know, so it changes nothing instead.
- **The script that tells nginx about the projects** writes everything in the deployer's copy of the list. So the deployer keeps two: `projects.json` with only its own projects, for that script, and the whole list as `list.json`. The script writes a name for every port, such as `platform_engram_app` for an entry with `port` and `platform_vyoh-gg_api` for one in `ports`, so an nginx file of a project itself can use it.
- `pnpm platform launch --server vyoh-argus` puts a project there. The other commands find the server in the list.
- A project moves to another server by hand: its database does not go along.

**argus runs the same programs as `vyoh`:** the deployer, the nightly backups, and one nginx entry for all projects. Ansible puts them there from `infra`, where `servers/` sets up argus already. Two files needed a change for that:

- `nginx/platform.conf` sent everything on port 80 to https. Now the folder where Let's Encrypt asks for its proof is an exception.
- `deployer/compose.yaml` wanted the key with which `vyoh` sends copies to argus. Now that file is the same on both servers, and a second one has what only one of them needs: the name of the server, and on `vyoh` that key. Compose adds the second file by itself.

What is different on argus:

- **Its certificate** names each address on argus and is proven over port 80. argus cannot get one for `*.vyoh.gg`, because only `vyoh` can answer for that name. It is called `projects` there too, so the nginx entry can stay the same.
- **Its gate** has a key for its sessions and an emergency password of its own.
- **By hand, once:** ports 80 and 443 in Hetzner's firewall, the two DNS records of `argus.vyoh.gg` for IPv4 and IPv6, and the gate. **By hand, per address:** a DNS record at Namecheap that leads to `argus.vyoh.gg`, because `*.vyoh.gg` points to `vyoh`. After that the name in `servers/inventory.yaml`, and the setup once more. An address that goes takes the other way around, because one name that no longer leads to argus stops the renewal for all of them. So would an nginx entry of its own on port 80 for one of them, such as `logs.vyoh.gg`.
- **The nightly backup** of its databases is tested on argus and sent to Backblaze only. argus has only the public key. So it still cannot open the copies that come from `vyoh`. Both servers send to the same bucket, each with a key of its own, because the names of projects are unique over both and `platform backup drill` reads one bucket.
- Hetzner's own backups stay off. With the disk of argus, the logs, the numbers and the copies of more than 30 days old would be lost.

## Secrets

Pulse needs the addresses of its Discord channels, and until step 1 a project could not get any secret. The project file names what it needs, each with an example:

```jsonc
"secrets": { "DISCORD_MUST_ACT": "https://discord.com/api/webhooks/1/example" }
```

1. `pnpm platform secret DISCORD_MUST_ACT` asks for the value, encrypts it with `age` for the project's server and for the owner, whose public keys are in `infra`, and opens a pull request in `infra` with the file `secrets/<project>/DISCORD_MUST_ACT.age`.
2. The build writes the names in a label of the image, `gg.vyoh.run`, which says for each container how it has to run: its start command, its memory and cores, whether it gets the database, and which secrets. Its form is in the [README of the deployer](../deployer/README.md). A project with one container has `app` there, and gets all of its secrets. The migration gets none.
3. The deployer opens the files with a key that was made on that server and never leaves it. It gives the project its secrets as environment variables. How is in the [README of the deployer](../deployer/README.md), under "Secrets".

- One file per secret, and not one per project, because changing one value then opens none of the others and needs no private key on the laptop.
- When a secret that a version names is not there, the version waits, as it does for an image that cannot be pulled. The deployer reports to pulse which one.
- A new value counts from the next deploy. `pnpm platform deploy` does one without a new commit. A version that comes back has the values that it was started with, because a wrong new value would otherwise take the way back away.
- What is sealed also names the project, its repo and the secret. So whoever can write in `infra` cannot read a secret by copying its file to a project of their own, or by giving a project on the list another repo.
- `platform verify`, the tests and the laptop use the examples. In a project with secrets, `verify` also sets `EXAMPLE_SECRETS`, so that work that starts by itself leaves out what calls others. The code finds it as `app.deployment.hasExampleSecrets`.
- The deployer, the backups and the scripts on the servers are not projects. Their keys are put in a file on the server with a command, as the settings of the backups are now.

## A fact

A sender posts a fact to `https://pulse.vyoh.gg/api/facts`, as a [CloudEvent](https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/spec.md), an open standard for the envelope:

```json
{
  "specversion": "1.0",
  "id": "vyoh/2026-12-27T02:30:41Z",
  "source": "backups.vyoh",
  "type": "gg.vyoh.backups",
  "subject": "vyoh",
  "time": "2026-12-27T02:30:41Z",
  "data": {
    "outcome": "ok",
    "nextBefore": "2026-12-28T05:30:00Z",
    "databases": [
      { "name": "hello", "bytes": 1258291, "tested": true, "places": ["vyoh-argus", "Backblaze"] }
    ]
  }
}
```

Pulse decides on three things in `data`. The rest is for the console.

| Field | Holds |
|---|---|
| `outcome` | `ok`, `failed`, or `skipped` when the sender decided not to act |
| `nextBefore` | the time before which the next fact has to come |
| `text` | why it failed or was skipped; needed for both, and at most 500 characters |

In these types pulse also reads what the rules below need. Any other field is welcome, and is kept as it is.

| Type | Subject | Pulse reads |
|---|---|---|
| `gg.vyoh.server`, the report of every minute | the server | `projects` with `name`, `address`, `audience` and `live`, `containers` with `name`, `databases`, and `disk` with `free` and `total` |
| `gg.vyoh.container` | the project and the container, such as `vyoh-gg/api` | |
| `gg.vyoh.deploy` | the project | |
| `gg.vyoh.restore` | the project whose database was restored | `dumpedAt`, when the dump was made |
| `gg.vyoh.backups` | the server | `databases` with `name` |
| `gg.vyoh.drill` | `Backblaze`, where the copies are that were tested | |
| `gg.vyoh.copies` | the server that keeps copies of the backups of others | |
| `gg.vyoh.system-updates` | the server | |
| `gg.vyoh.restart` | the server, and it failed when a restart waits for too long | |
| `gg.vyoh.update-bot` | `vyoh-updates`, the App that opens the pull requests | |
| `gg.vyoh.way-out` | `Discord` or `healthchecks.io`, for who tells the owner beside pulse | |

The exact form is in the `contract.json` of pulse. A new type or field can be added at any time, and each step that brings a sender adds what it needs.

- **Doubles.** The standard says that `source` and `id` together are unique. A sender can therefore send the same fact again without harm. The id of a night holds the time at which its round ended, so a night that is done again is a new fact.
- **Senders are a list in pulse's code.** It says for each one on which server it runs, which types it sends, and whether `nextBefore` has to be there. It also has the hash of its key. The keys are random and long, so the hash may be public. A new sender is a pull request in pulse, and no secret travels to it.
- **A sender keeps a fact until pulse says that it has it.** For a state, such as "the server is alive", only the newest counts. For deploys, the history file of the deployer is the queue. It has the reason of a failure, and a line when a version waits for a secret or a site cannot be brought back. The other programs on the servers keep their last report, also when they start again, and try every five minutes. The scripts do that together: each leaves its newest fact in a folder, and one small program sends what is there, with one key for each server. The bot and the drill try three times and then end with an error.
- **How long.** Of the reports and checks that come every minute, pulse keeps the newest and each change of state. It keeps all other facts for 180 days.
- **A report names everything** that its server has, also a container that does not run. What the newest one leaves out no longer exists for pulse, and neither do its problems. So a deployer that cannot read its containers sends no report.
- **Between projects.** A fact such as "episode ready" fits the same envelope and address. Pulse passes nothing on until the first project listens.

**The time comes from the sender,** because the schedule is there already. A list of schedules in pulse was the other option, and would have to agree with every program.

## From facts to problems

A signal is a source, a type and a subject together, such as the nightly backups of `vyoh`. Every 15 seconds pulse does a round, in which it works out the state of each signal:

| State | When |
|---|---|
| fine | the last fact was `ok` or `skipped`, and the next is not late |
| failed | the last fact was `failed`, a site failed three checks in a row, or a report came with a clock that is more than a minute off |
| late | `nextBefore` has passed |
| unknown | nothing was heard yet, the server that reports it is silent, or facts could not come in |

Failed and late open a problem, and the next good fact closes it.

**Never heard counts too.** A sender on pulse's list that is not heard within 26 hours after it was added is late. So is a database that the deployer names, and that no nightly round named in 26 hours.

**One cause is one problem:**

- When a server is silent, what it reports becomes unknown and opens no problem. Its sites keep a state of their own, because pulse checks them itself. When they answer, the problem says that only the deployer is silent. When none of them does, they are part of the problem of the server. A fact that comes in after the server fell silent still counts, so a backup that fails then is a problem of its own.
- A server is silent after 5 minutes, and a site is down after 3. So a problem with a site waits, for at most 5 minutes, while the last report of its server is more than 2 minutes old. So does anything of that server that is late. Right after pulse was away it waits for as long as nothing is called late.
- A site that is down while a container or a deploy of the same project has an open problem is part of that problem. For a deploy that is only so when the site went down with it, and not more than 5 minutes later: that problem stays open until the next good deploy, and would hide every outage until then. While a server is silent nothing new is known of its containers and deploys, so what was wrong there before explains only what it explained already.
- Sites that depend on one thing, such as those on the media server, form a group in pulse's code. When a whole group fails, or every site of a server, that is one problem. When both are true, it is the problem of the server.
- When all servers are silent and outside sites answer, nothing reaches pulse. That is one problem too. A server that is down for sure, because its sites do not answer either, keeps its own.
- When no other server and no outside site can be reached, pulse itself is cut off. Nothing else is sent until a good round after it. That is also so while reports still come in, because pulse then has no way out to Discord either.
- When the checks of the sites stop, that is one problem, and what was known of a site stays.
- A disk that fills up is one problem, together with what the deployer says of that disk below 25 GB.

**When pulse was away or cut off,** it calls nothing late for 10 minutes, so the senders can catch up. When that took more than an hour, or its database was restored, facts can be missing for good. What is overdue then becomes unknown until its next fact, for at most 26 hours, and one message says since when pulse was away. The report of a server is an exception: the next one comes within a minute, so it is late after the 10 minutes. After a restore, what only comes when something changes, such as a deploy, is unknown for 26 hours too. A restore is done by the deployer, which reports it, so pulse also knows that of itself.

**When a server comes back, or facts arrive again after nothing reached pulse,** what is overdue gets the same 10 minutes, and the sites of that server get 3. A server that was away for less than 5 minutes was never called silent, and gets them too.

**A disk that fills up** is known before it is full, from the free room in the reports. Pulse looks at how much came in per day over the last 3 days, or the last 7 when that is more, without the busiest day. The room is what is left until the disk is full, and on argus until 20 GB is free, because from there on it refuses copies of backups. Pulse warns when the room is gone within 14 days at that pace, or when it is less than 10% of the size of the disk. The rest of the rule, and what solves it, is in the README of pulse, under "Disks". It can say something about a pace from the fourth day on.

**A collector that runs and sends nothing** is a problem too. Every 5 minutes pulse asks Prometheus when the newest number of each server was measured. After 15 minutes without one, while that server does report, pulse opens a problem. While Prometheus does not answer, it opens none, and a collector whose container stopped is told by the deployer. Two things are still noticed by nobody: logs that stay away while the numbers come, and a Prometheus that runs and does not answer. The second is only in pulse's log.

**A project that leaves the list** takes its deploys and its site with it. Its database stays and is still backed up, so that signal stays too. A sender that stops for good leaves pulse's list.

**The check container of a new version** is a second pulse for a moment. It does no rounds, checks no sites, and sends and pings nothing.

## Messages

All problems go to one Discord channel, with a mention of the owner. Times are those of Brussels:

```
@Jonas  Nightly backups of vyoh are late
Expected before 06:30. Last good one: 26 Dec 03:30.
First: `docker logs --tail 50 platform_deployer-backups-1` on vyoh
```

**What is sent is one table in pulse,** with a row for each kind of message. Most kinds are a type of fact with an outcome: good, failed or late. A waiting restart is a type of its own, because its message has other hours than one about the updates. A certificate that runs out and a disk that fills up are kinds of their own. So is what pulse finds out itself: a silent server, a group of sites, nothing that reaches pulse, a database without a backup, and that it was away itself. What it says once it is over and the morning reminder are in there too. A row says whether there is no message, one without a mention or one with a mention, between which hours, and with which text. The text has places for what pulse knows, such as the name, the server, the last good time and the reason. No other part of pulse decides about a message or holds a text.

- **In this plan the table is in pulse's code.** Every problem sends a message with a mention, and good facts send none. Later the owner changes the rows in the console (see "Later").
- **A row without a message only stops the message.** The console still shows the problem, and says that no message is sent for it. The morning reminder says how many of those are open.
- **"First"** comes from this table, and never from a sender. What a sender writes in `text` cannot mention anyone and is shown as plain text, whatever the text of the row is.
- **It closes itself.** Pulse changes the same message to what is so now, such as "id.vyoh.gg is up again, after 1 min". A webhook can change its own message (Discord's documentation). A change notifies nobody, as a trial with a phone showed on 2026-12-28. The notification that came before it keeps its old text.
- **A problem that comes back within an hour** first uses its old message again, without a mention. When it is still open 10 minutes later, a new message with a mention takes its place.
- **A problem that is over before its message could leave** is not sent. The console still shows it.
- **Every morning at 9** one reminder names all that is still open, except what gets its first message at that same hour.
- **The update bot, a waiting restart, a certificate that runs out, a disk that fills up and a collector that sends nothing** are only sent between 9 and 21 h. Outside those hours the message waits until 9.
- **What Engram sends** stays as it is: `/messages` with its own fields moves along from `notify.vyoh.gg`, and goes to its own channel without a mention.

Grafana sends no warnings, so there is no second message about the same thing.

## Who reports what

| Sender | Fact | Failed | Late |
|---|---|---|---|
| Deployer, on both servers | every minute: free disk and memory, per project what is live, what is wanted and the hold, and per container its memory | less than 25 GB of disk free, or a clock that is more than a minute away from that of argus | 5 minutes |
| The same | a container that turned bad or good again, except in the first 3 minutes of the deployer | it restarted three times in an hour, or it does not run in two reports in a row although Docker has to restart it | never |
| The same | a dump that took the place of a database | never: who asked for it sees that on the laptop | never |
| The same | each deploy | it failed, it waits for a secret, or the site cannot be brought back | never |
| Deployer on `vyoh`, and pulse itself | whether it can use Discord (only the deployer) and healthchecks.io, when that changes | it could not for an hour | never |
| Nightly backups, on both | the round of a night, with for each database its size, its test restore and where the copy went | any part of it failed | 3 hours after the start of the night |
| Copies on argus | for each project that sends its backups there, the newest copy | nothing new in 24 hours | the next morning at 07:00 UTC |
| System updates, on both, every morning | last good update, and since when a restart waits | no good update for 3 days, or a restart that waits for 7 | the next morning at 9:00 |
| Update bot | its run, also one by hand | a job of it failed | 3 hours after its next planned run |
| `platform backup drill` of all projects, on the laptop | the newest copy of each at Backblaze, opened and restored | one of them could not be used, or there are none | 95 days |
| Engram | each of its nightly jobs | the job ended with an error | 26 hours |

- **A round of backups is one signal,** because an outage at Backblaze fails every database at once. A night can take more than its first hour: each place gets three tries.
- **An update is good** when Debian could read every list of packages and installed all that it may, or found nothing. Debian itself only warns about a list that it cannot read, so a setting makes that a failure. The versions of Docker, which are updated by hand, are not looked at.
- **A drill of one project** is not reported, because a good one would close what is wrong with another. Neither is one that could not look, for example without a network: that says nothing about the copies.
- **A container that someone stops by hand** counts too, because Docker does not tell the difference. One that stops by itself when it is done, such as a migration, has no restart rule and does not count. The logs and pulse itself are containers too, so this also covers them.
- **The numbers per container** come from Docker, through the deployer. The collector could not give them: cAdvisor, which is in it, finds no container by name with the image store that both servers use.

**Sites** are checked by pulse itself, all at the same moment, every minute. It judges them together, so one cause does not come out as several problems. The projects come from the deployers' reports, once a version of them is live, so a new one no longer has to be added by hand. Pulse takes only `vyoh.gg` and names directly under it from a report, and asks them for `/health`, unless the address is on its own list too. Other sites, such as vyoh.gg and Plex, are a list in pulse's code, with their path, server and group. The eight sites behind Plex have a path that the program itself answers, because nginx on `vyoh` answers their `/` with a redirect, also when the media server is down. `plex.vyoh.gg/identity` leads to the Plex server, and nginx answers it to argus only. Three sites of others on that list only show whether pulse has a network. Three failures in a row are a problem, so it takes 2 to 3 minutes where the old script needed 15 to 30. Each check is a fact with a `nextBefore`, so checks that hang show as late. Pulse also reads each certificate, and warns when a quarter of its time is left, as that script did.

## Who watches pulse

| Silent | Who notices | How the owner hears |
|---|---|---|
| `vyoh` | pulse | Discord |
| pulse, or all of argus | the deployer on `vyoh`, after 10 minutes | Discord, with its own copy of the channel's address, and again every day while it lasts |
| only pulse's way to Discord | the deployer on `vyoh`: pulse's answer to a fact says since when a message is waiting | Discord, after 15 minutes |
| both servers, or Discord for both | healthchecks.io, after 15 minutes | mail |

- **Pulse's answer to a fact** also says when its last round was. When that is more than 2 minutes ago, it is no good answer, and 10 minutes without a good one is silence. So a pulse that answers and does nothing more is told after about 12 minutes. A clock on `vyoh` that is 2 minutes ahead looks the same, and pulse tells that one too.
- **One check at healthchecks.io** gets a ping every five minutes from pulse and from the deployer on `vyoh`. Each pings only when it has no message that Discord did not take for 15 minutes. Pulse does so only after a good round, and the deployer only when it asked pulse something in the last 10 minutes. So the mail comes when neither can tell the owner anything, and the check stays "down" until one of them can.
- **When only pulse's way to Discord is broken,** its answer also has the titles of what waits, and the deployer's message names them. Only the deployer on `vyoh` gets them, because they say what is wrong.
- **"Every day"** is from 9 in the morning on, as the reminder of pulse. A new message with a mention then takes the place of the one before.
- **On argus pulse pings, and not the deployer.** With `vyoh` and pulse both gone, a ping from there would keep the mail away.
- **The ways out are tried beforehand.** At its start and once a day the deployer on `vyoh` asks Discord whether its address still exists, which sends no message. Both read what healthchecks.io answers to a ping. When one of these is wrong for an hour, that is a problem like any other, as the fact `gg.vyoh.way-out`. When both cannot use the check, it is one problem.
- The message of the deployer changes to "solved" too.

**What ends:** eight checks at healthchecks.io, the Cloudflare Worker, GitHub's schedule for the status page and its Python script. The page `status.vyoh.gg` stays on GitHub Pages, where it also opens when both servers are down, and reads its data from pulse. The data for it is open for everyone. It holds the state and the last 90 days of the projects for `users` and of our other sites, and no reasons. Pulse itself, the throwaway project and sign-in at `id.vyoh.gg` are left out. Eight media sites are one line in it, and only the console sees them by name. When it is old, the page says so.

## The console's first page

It is live at `console.vyoh.gg`, since 2026-12-28 with what needs the owner, the servers and the projects, since 2026-12-29 with graphs, and since 2026-12-30 with two views. Its code is in [`console`](https://github.com/sergeantjonas/console).

| View | It answers | Status |
|---|---|---|
| **Overview** | How is everything now? | live |
| **Timeline** | What happened when, and what else happened then? One line of time for everything, and a map of what still fits on each server | live |

**Overview,** from top to bottom:

- **What needs the owner,** in words. A container with a problem brings the graph of its memory, and a disk that fills up its own graph.
- **The servers,** each with its processor, memory, network and disk. The disk shows 30 days back, and 30 ahead at the pace that pulse found.
- **The projects,** with their memory and their deploys. A row opens to its processor, its last ten deploys and, with a database, its last seven nights of backups.
- **The sites,** with how fast they answer and when they were down. A row opens to its 90 days.
- **The backups** of the last 14 nights, for each server.
- **The jobs.** A row opens to its last results, and the backups and copies to seven nights with each database.

**Timeline,** from top to bottom:

- **What needs the owner,** as in Overview.
- **Room and backups:** the disk of each server and its last 14 nights. They change slowly, so they have days of their own.
- **One line of time** with the servers, the projects, the jobs and the sites below each other, so what happened together stands together. Each run of a job is a dot, a triangle for a restart that waits, or a cross when it failed. A row opens to the same as in Overview.
- **The map,** which is closed until someone opens it. It divides the memory of a server by the limits of its containers, because these say what still fits. A container without a limit is named below it.

Every project and server has a link to its page in Grafana.

- **The view, the period and the moment stay** when the view changes. The view and the period are in the address. Without a view, the console opens with the one of last time in that browser, and the first time with Overview.

- **All graphs share a day, a week or a month, and one moment.** A slider or a click chooses it, and the figures beside the graphs follow. Only the disk has days of its own.
- **The height of a graph is the real limit,** so a quiet server looks quiet. A grey field is a time that nobody measured.
- **When the numbers over time do not answer,** the page says so once. Memory, disk, deploys, outages and nights stay, because they do not come from Prometheus.

- **A problem names what else it explains,** such as "Also down: trial.vyoh.gg".
- **Every site of ours that pulse checks** is there by its own address, with its outages of 90 days. That includes the nine media sites, of which the status page names only Plex.
- **Each state has a shape beside its word:** a filled circle for fine, a triangle for late and a cross for broken.
- **Unknown** is an open grey circle, with since when and what was known last. It never looks like fine.
- **A decision not to act** shows its reason, such as "Skipped: it does not run on Sunday".
- **When pulse does not answer,** everything on the page is unknown, with the age of the last answer.
- **A backup is only fine** when it was made, tested and stored in every place. Until vyoh.gg and Engram have moved onto the platform, their backups are not in the console.
- **The top is only green** when nothing is open and pulse calls nothing late, failed or unknown. Pulse can wait some minutes before it makes a problem of what is late or failed, and does not call a new sender late for 26 hours.
- **The server of the console asks,** once a minute and more often while a page is open. It keeps the last answer in memory, so the page can show how things were right before pulse went away. For the graphs of a day it asks every 10 minutes without a visitor. After a restart there is none.

The console has no database: everything comes from pulse. `GET /api/state` and `GET /api/sites` are asked together, and `GET /api/facts`, the last facts of one signal, when someone opens a project or a job. The graphs come from the routes under "Logs and numbers". These routes are the first contract between two projects. The console keeps a copy of pulse's `contract.json`, with the commit that it came from, and gets its types from it. `pnpm platform contract take` writes both, as [`starter.md`](starter.md) describes under "Contracts".

## Logs and numbers

| Part | Where | Limit |
|---|---|---|
| Collector (Grafana Alloy), and a filter between it and Docker | both servers | 256 MB, and 64 MB |
| VictoriaLogs, for the logs | argus | 512 MB, 30 days, 5 GB of disk |
| Prometheus, for the numbers | argus | 256 MB, 180 days, 5 GB of disk |
| Grafana, with its settings, plugin and pages in its image | argus | 512 MB |

They run from a Compose file in `infra`, like Keycloak. The images are named and tested in `platform`, in a folder `monitoring/`, so the update bot sees them.

**VictoriaLogs and not Loki,** because argus refuses backup copies when less than 20 GB of disk is free. VictoriaLogs has a maximum size. Loki has none, and its documentation does not support storage on a plain disk for production. In the trial 300,000 lines took 4 MB in VictoriaLogs and 65 MB in Loki. The servers write about 80,000 lines a day. With a limit of 256 MB, VictoriaLogs was killed when those 300,000 came within 2 seconds. With 512 MB it used 258.

- **The way in.** Both stores and Grafana listen on argus's loopback address only, where no container of a project can reach them. Nginx passes on two paths under `logs.vyoh.gg/write/`, for a collector with the key of its server, and `logs.vyoh.gg/read/numbers`, for pulse with a key of its own. Everything else there is behind [the gate](sign-in.md#projects-only-for-the-owner).
- **When argus is away,** the collector tries again without end. In the trial it lost nothing that way in 30 seconds, and 57 of 60 lines with three tries. Logs wait in the files of Docker, and the collector goes on in the newest one, so a container that wrote more than 10 MB meanwhile loses the oldest part. Numbers wait for at most 8 hours, and Prometheus is set to take them that late. The numbers per container, the room on the disk and the answer times of the sites have a gap then, because they come from pulse on argus itself. A collector that is restarted while argus is away loses the lines and numbers that waited.
- **The numbers per container** are in the deployer's reports. Prometheus fetches them from pulse every minute, with a key. While a server is silent, pulse gives none for it, so an old number does not look like a new one. How long each site took to answer its last check comes along, as `vyoh_site_answer_seconds`. A site that is down has none.
- **The collector reads the logs as files,** from the folder of Docker, and asks Docker itself only for the names. A filter lets nothing else through. The settings of every container are in that folder too, passwords included, so the collector is as sensitive as the deployer. It also uses the network of the server, or it would count only its own traffic.
- **The numbers of the server** are load, processor, memory, disk and network, once a minute. The room on the disk comes from the deployer's report, because the collector would have to see the whole disk for it.
- **The console asks pulse,** and pulse asks Prometheus at `/read/numbers`, two questions at a time. So the console knows nothing of Prometheus, and the contract is with our own program. The routes and the graphs in the console are there since 2026-12-29.
- **The routes for the graphs:** `GET /api/numbers/servers`, `/api/numbers/projects` and `/api/numbers/sites` give a day in steps of 10 minutes, a week in hours or a month in steps of 2 hours. `/api/numbers/now` has the newest of what changes quickly, and `/api/numbers/container` the memory of one container over the last 24 hours. Without Prometheus they answer 503, and the rest of pulse goes on. `GET /api/runs` has the deploys and jobs of 30 days, from pulse's own database. The README of pulse says how to read the lists.
- **Visitors' addresses stay where they are.** Nginx's list of visits is not collected, and neither is the log of Engram's web container, which holds the same. That container goes when Engram moves onto the platform, and the exception with it. In every other line the collector masks what is personal or secret before it leaves the server: addresses, names that somebody typed to sign in, mail addresses, keys, and what is behind the question mark of a request. The README of `monitoring/` has the list.
- The system log is collected too, without the lines of `sudo` and Ansible, because those have whole commands in them.
- Nothing here is backed up.

## What can go wrong

| What | What stops it |
|---|---|
| A key of a sender leaks | It can only report as that sender, and cannot say what the owner should do. A new key is a pull request and a new setting |
| A sender says that all is well while it is not | Nothing in pulse. So each reports what it checked last, such as the test restore, and not that it started |
| The key of a collector leaks | Whoever has it can write false numbers for any server, and false lines for its own. It cannot read or remove anything |
| The key with which pulse reads the numbers leaks | Whoever has it can read the numbers of both servers, and not the logs. It cannot write anything |
| A mistake in the list | It stops changes on both servers. What runs goes on |
| Someone else can write in `infra` | They can read no secret. They can take a project off the list, or give one a value of their own or an older one. With another key in `secrets/keys.json` they would read the next value that someone seals, so `platform secret` shows the keys before it asks |
| A project is taken over | Whoever did it has the secrets of that project, and of no other |
| Someone has root on a server, or may use Docker there | They can read the secrets of every project on that server |
| argus is broken into | The copies of backups stay closed, and so do the secrets and the passwords of `vyoh`. Whoever did it can remove the copies on argus. At Backblaze they can hide those of `vyoh` or add false ones, but the real ones stay there for 30 days. They can read the logs of both servers and the repo `infra`, and silence every warning |
| A project on argus is taken over | It cannot reach the stores of the logs, and has no key of pulse but its own. The key of the console can also change messages once that is built |
| Pulse's database is lost | It is restored from Backblaze. What it missed since then becomes unknown until the next fact |
| A clock is wrong | Both servers keep theirs with NTP, and pulse compares the time in the reports of every minute with its own. Those are never sent again later, so an old time means a wrong clock |
| Logs fill the disk | Both stores have a maximum size, and pulse warns of a disk that fills up. At night that message waits until 9, so a disk that fills within hours can refuse copies first |

## Build steps

Each step fits one session and can be merged on its own. What goes to a server, to `infra` or into the settings of GitHub and Hetzner waits for a yes from the owner. The steps come after steps 1 to 6 of the updates, because both change `launch` and `verify`. Steps 3 to 9 of sign-in come after step 11 here.

1. **Secrets for projects,** in `platform`. Done on 2026-12-27. The field, the label `gg.vyoh.run` with all of its fields, the command, and the deployer that opens them. The project file also gets `memory` and `cpus`, because Engram needs more than 256 MB. The deployer gives everything in a restored dump to `app`, for the data of both apps. Then the packages are released. Done when the tests cover a secret that is missing, a file for another server, a changed value and a version that goes back, and no value shows in a log. A container with its own limits runs with them, and an image without the label runs as before. An image with several containers, or with a `databaseMemory` other than 256, is not deployed, and the log says why.

   - **Tried from start to end** on an empty Debian with the server's own files, and a stand-in for GitHub. A project from the template waited for its secret and touched no database. The value was typed in a terminal, and after the merge the version went on by itself, with its own limits. No log had the value, and of the deployer's files only `secrets.json`.
   - **The deployer was swapped** while `hello` was visited ten times a second, and all 224 visits were answered. Without its key Compose refuses to start the new one, and the old one goes on. On `vyoh` itself no project started again, and 180 visits to three sites were answered.
   - **An older deployer** started a version without its secret, also after going back, and the site was down until the next deploy with the newer one. So once a project has a secret, going back to a deployer from before commit `2915e8e` is no way out.
   - **A version that comes back** has the values that it was started with. That was a choice while building: a wrong new value would otherwise take the way back away.
2. **The list knows servers,** in `platform`. Done on 2026-12-27. The field, the deployer that takes only its own, its two copies of the list, and the commands. `ports` beside `port`, `vyoh.gg` as an address, and the script for nginx come with it. Done when the tests cover one list with two deployers and a name that is on both servers. They also cover a port that two projects have, one of them in `ports`, and an entry with `ports` that stops no other project. The new deployer runs on `vyoh` with a key for its secrets, and nothing else changed there.

   - **A deployer that does not know the name of its server** does not start. One on argus that forgot it would start every project of `vyoh`.
   - **A field that the deployer does not know** refuses the list, so a typing error in `server` cannot put a project on `vyoh`. A new field in the list therefore needs a new deployer on both servers first.
   - **The deployer was swapped** on the laptop, from the one that ran on `vyoh` to the new one, back, and forward again. A project was visited 281 times meanwhile, and every visit was answered.
   - **On `vyoh`** only the deployer and the nightly backups got new containers, and 198 visits to three sites meanwhile were all answered.
   - **The new script for nginx** gave the same answers as the old one, and 49 visits during the change were all answered. On `vyoh` every site answers as before. With `ports` in the list, the old one writes a file that nginx refuses, and then nothing changes.
   - **`platform secret`** refuses a project that is not on the list and in no open pull request for it. It would have to guess the server.
3. **argus answers on the web,** in `infra`. Done on 2026-12-28. The role for nginx, its certificate and its password, tried on an empty Debian first. The password is made by hand. The firewall, and the DNS records: two for argus itself, the three of this plan and one for a throwaway project. Done when each address says over https that nothing is there, a trial renewal passes, and all is back after a restart. On `vyoh` the changed entry gives the same answers as before. It takes requests of 8 MB and waits 120 seconds for an answer, for Engram's library walk of about 3 MB.

   - **`pulse`, `console`, `logs` and `trial.vyoh.gg`** say that nothing is there, over IPv4 and IPv6, with one certificate from Let's Encrypt. The trial renewal passed. After a restart argus answered again within half a minute, without help.
   - **On `vyoh`** every answer that was measured is the same as before, except that requests of 1 to 8 MB now reach the project. 648 visits to three sites, before, during and after the change, were all answered as usual. The 120 seconds were only seen in the trial, because no project on `vyoh` has an answer that slow.
   - **Without a deployer** there is no list, and nginx then knows no project. In the trial it knew them as soon as the list was there.
   - **Nothing warned** of a renewal on argus that failed, until step 11. Since then pulse warns when less than a quarter of the certificate's time is left. The first one is valid until 2027-03-27.
4. **argus runs projects,** in `infra`. Done on 2026-12-28. The role for the deployer and the backups, with their keys, and `make-backup-keys.mjs` that also makes those for argus. Done when a throwaway project with a database and a secret goes live there through `launch`, a broken version of it goes back, and its backup is opened with `platform backup drill`.

   - **`argus-trial`** answered visitors at `trial.vyoh.gg` with its secret, 13 seconds after argus saw the deploy. A second version passed every check and crashed once it was live. argus brought the first one back by itself, and visitors saw "Not running" for about 3 seconds. The drill opened the copy of its first night and found 2 tables and 2 rows, as it should.
   - **On `vyoh`** nothing was replaced. Its Compose file is in two parts now, and Compose saw no difference. 120 visits to three sites meanwhile were all answered as usual, and a copy of a night right after it arrived on argus.
   - **By hand, once:** the setup, the key for the list on GitHub, a check at healthchecks.io, and the key for the bucket. The setup makes the two keys that never leave argus.
   - **`launch` always names the DNS record** as something left to do for a new project on argus, also when it is there. It does not look at the address before the entry is merged, and after that the address first gives the same page as without the record.
5. **Pulse finds problems.** Done on 2026-12-28. The project `pulse`: `/api/facts`, the list of senders, the states and `GET /api/state`, with their contract. Done when the tests, with a clock of their own, cover each state and each rule for one cause. They also cover a double, a wrong key, a sender that never came, pulse being away for five minutes and for a day, and the check container. The list of senders is empty until step 6, and the tests have their own: the key of a test is public, so anyone could report with it. Steps 7, 9, 10 and 15 each add their own senders, or pulse would call them late before they exist.

   - **The addresses are under `/api`,** as in every project. The plan first had `/facts` and `/state`.
   - **Tried with random faults,** 203 runs of 25 steps on the merged code: servers that fall silent, sites, containers and deploys that fail, and pulse that is away, with everything repaired at the end. Every problem closed, nothing stayed wrong without a problem, and nothing was in two problems at once.
   - **A round** with 136 signals takes 2 ms on the laptop, and an answer of the state 2 ms and 51 kB.
6. **Pulse tells the owner.** Done on 2026-12-28. Discord, the table of messages, the reminder, and pulse goes live on argus. Done when a fact sent by hand becomes late, gives a message, and that message changes after the next fact. In the tests, a changed row changes the message, a good fact can send one, and a row without a message still gives a problem in `GET /api/state`. Discord that is away for a while loses nothing.

   - **On the live pulse,** the fact sent by hand was late at 14:26:43. Its message came 9 seconds later, on the phone too, and changed 12 seconds after the next fact. The sender for it is off the list again.
   - **Not built yet:** `/messages` for Engram, which comes with step 15. The rows for the update bot and a waiting restart came with step 10, and the one for a certificate that runs out with step 11. The hours that a row can have are there.
   - **Two secrets:** the address of the channel, and the owner's id at Discord, because the repo is public.
   - **A message can come twice** when Discord took it and its answer got lost. The first one then stays as it was. Discord gives a webhook no way to find it again.
   - **Hostile text** was tried at Discord itself, and all of it showed as plain text. The notification on a phone shows Discord's raw text, so pulse puts a backslash only where Discord gives a sign a meaning.
   - **Too much at once:** of 40 messages in 16 seconds, Discord refused three and asked for a wait of at most 1.4 seconds. Pulse tries again after 5.
   - **A round** with 139 signals takes 2.2 ms on the laptop, and took 1.6 before.
7. **The deployers report.** Done on 2026-12-28. The report of every minute, containers, deploys with their reason in the history, and the numbers that Prometheus will fetch. A container is named by its project and its own name, such as `vyoh-gg/api`, and a project is live when all of its containers are. Done when a failed deploy of the throwaway project, a container that keeps stopping and a deployer that is stopped each give one message, and a restart of argus gives none.

   - **On the servers** only the deployer and the nightly backups got new containers, and 780 visits to four sites meanwhile were all answered. Pulse took the whole history of both, 41 lines with 6 failures in them, without a message.
   - **Three faults on purpose** gave one message each. A container that was stopped three times was told 32 seconds after the last stop. A version that crashed once it was live was told a minute after that, and the older one was back after a second. A deployer that was stopped was told after 5 minutes. The last one changed to "Solved" 10 seconds after the deployer was started. The one about the deploy did with the next good deploy, and the one about the container with a new container. Without that it takes until the first of the three restarts is an hour ago.
   - **`vyoh` was switched off and on** for its provider in the middle of that, while its deployer was stopped. A deployer that someone stopped by hand stays down after a restart of the server, and nothing there says so. Pulse is the only one that notices.
   - **A restart of argus** gave no message in the 16 minutes after it. Each deployer lost one report, because pulse was not up yet, and the next one arrived.
   - **In its first 3 minutes** a deployer says nothing about containers. After a restart of the server they can stop a few times until their database is there, and Docker counts that as restarts.
   - **What a deploy tells, its container does not:** a new version in its first minute, one that broke, and a site that did not come back. A container that stands still for a restore is not told either.
   - **A restore that failed** is not told, only one that changed the data. Who asks for one waits for the answer on the laptop, and the problem would stay open until another restore works.
   - **`GET /api/metrics`** of pulse has the numbers for Prometheus, which reads them since step 14.
   - **Once an hour** each deployer sends its newest fact about each deploy and container again. So after a restore of pulse these are known again within the hour. Older lines of the history that were lost with it do not come back.
8. **`vyoh` watches pulse.** Done on 2026-12-28. The deployer's own message and its daily repeat, the outside check, and the daily look at both ways out. Done when `vyoh` sends a message once pulse is stopped, and also when pulse has a wrong address of Discord. With both addresses wrong, the mail comes, after about 50 minutes, and the check stays down.

   - **Pulse was stopped** at 19:16:42. The message was on the phone at 19:26:56, and it changed to "Solved" at 19:28:55, a minute and a half after pulse was started.
   - **Both addresses were made up** from 19:33 on, and a container was stopped so that there was something to tell. Its message began to wait at 19:35. The mail came at 20:20, and the check stayed down until `vyoh` could tell the owner again.
   - **With only the address of `vyoh` repaired,** at 20:33:12, it told at 20:35:57 which message of pulse was waiting. That is not at once: it first looks whether Discord answers, and then asks pulse once more, because `vyoh` can have been the one without a network. Once pulse had its address back, everything changed to "Solved".
   - **On the servers** only the deployer and the nightly backups got new containers, and all 384 visits to four sites meanwhile were answered.
   - **Not seen on the servers:** the daily repeat, and a restart of `vyoh` with this deployer. The tests cover the repeat.
9. **The backups report,** and `platform backup drill` too. Done on 2026-12-28. Done when a night with a database that does not run gives one message, and doing it again after the repair closes that. The two checks of the nightly backups at healthchecks.io go, one for each server.
   - **A database `trial` that does not run** was added on `vyoh`. The night failed at 21:57:30, and the message was sent 8 seconds later: one, which changed to "Solved" at 21:58:19, after a night without that database.
   - **The first drill** reported at 21:59:49. It opened and restored every copy.
   - **On the servers** only the deployer and the nightly backups got new containers, and all 610 visits to the sites meanwhile were answered.
   - **The two checks** hear nothing any more since 22:00 that day, and a night on each server without them reached pulse.
   - **Not seen on the servers yet:** a night at its own time, one that is late, and a report that waits for pulse. The tests cover them.
10. **The scripts and the bot report.** Done on 2026-12-30. The copies on argus, a new script for the system updates of both servers, and the last job of `updates.yml`. Done when each of them was made to fail once and gave its message. The checks of argus and of the update bot at healthchecks.io go.

    - **Three made-up faults on argus at once** gave one message each: a copy that was too old, updates that had stopped for 4 days, and a restart that had waited for 8. The messages were sent 13 seconds after the faults, and changed to "Solved" 7 seconds after the repair. The old check of argus mailed about the old copy in the same minute.
    - **The bot failed** because its App was suspended. The message named the two jobs, and closed when only those were repeated.
    - **A morning without the bot:** its workflow was switched off. The bot was late at 8:17, and the message came at 9:00. The old check mailed too. The message closed after a run by hand.
    - **At 9:00 the owner was told twice** that morning: by the message that had waited for that hour, and by the reminder a few seconds later. The reminder has to leave such a problem out until the next day.
    - **Debian calls it a success** when it can reach no list of packages at all. On both servers, one list that cannot be read is a failure now. Without that, a server that gets no updates would report that all is well.
    - **A package that Debian keeps back** is not noticed. For that, the script would have to know since when each one waits.
    - **Not seen on the servers:** a script that stays away, a fact that waits for pulse, a real kernel that waits for a restart, and any fault on `vyoh`, which runs the same scripts. The tests of pulse cover the first. The second was played on an empty Debian, and the third only with a stand-in for Debian's file.
11. **Pulse checks the sites.** Done on 2026-12-29. The checks, the certificates, the history of 90 days, and the data for the status page and the console. Done when the throwaway project is on the old list too, was stopped, and both pulse and the old Python script saw it. The rule for certificates is tested with a clock of its own, against the old script. A report may name `vyoh.gg` itself, and `api.vyoh.gg` stays on pulse's own list, because a report has one address per project. The console shows all nine media sites with their history since that day (step 13), which was the condition for the switch. `status.vyoh.gg` reads from pulse since that day, and the script and its schedule are gone. The Worker and the secrets of the old script go from about 2027-01-05, when nothing has to go back.

    - **`argus-trial` was stopped** at 14:25:45. The message of pulse came at 14:27, and at 14:27:55 its own check of the site had failed three times. It was one message, because the site is a part of the problem with the container. The old page called it down at 14:45:41, in its second round.
    - **A project that went live for the first time** that day, `ui.vyoh.gg`, was in pulse's data for the status page without being added by hand.
    - **The media sites** needed paths of their own. nginx on `vyoh` answers their `/` with a redirect, so a check of that said nothing about the media server. `plex.vyoh.gg/identity` leads to the Plex server itself, and nginx answers it to argus only.
    - **The certificate rule** gave the same answer as the old script in 20,000 made-up cases.
    - **A site could be down without a message** before this step. When a container had a problem and its deployer fell silent, a site that went down later was counted as a part of that problem. Random faults had shown it in step 8.
    - **A round** takes as long as before: 1.8 ms with the sites and signals of the tests, measured with both versions on the laptop.
    - **On the servers** the deployer and the nightly backups got new containers, pulse was deployed three times, and nginx on `vyoh` got the address for Plex. Nothing else changed.
12. **A project takes over a contract,** in `platform`. Done on 2026-12-28. The command that fetches the copy and makes the types, and its check in `verify`. Done when a field that the copy uses and the owner removed makes `verify` red.

    - **Tried with the contract of `hello`** in a throwaway project. Every check passed, and its image answered with data of the live `hello`, read with the types of the copy. `hello` has not removed anything from its contract, so only the tests show a removed field.
    - **For step 13:** the route `GET /api/state` of pulse names `console` as its user. Otherwise every route of pulse counts for the console, also those for the senders.
13. **The console.** Done on 2026-12-29. Steps 3 to 6 of the design system come right before it ([`design-system.md`](design-system.md)), and the design brief exists since step 1 there. The page uses the parts of `@vyoh/ui` and the look of the platform's own pages, and has the switch for light and dark. Done when it shows each state, also while pulse is stopped, at phone and desktop size, in light and dark, without errors that axe can find. A choice by hand holds after a reload.

    - **The first version,** done on 2026-12-28, was moved up to right after release 0.8.0, because pulse knew enough for the first three parts. The second one, done on 2026-12-29 after step 11, added the sites, the jobs and the rows that open. Engram's jobs follow with step 15, and show up by themselves.
    - **Seen without pulse** on the laptop: a stand-in for pulse was stopped while the page was open. Everything on it was unknown 13 seconds later, with the age of the last answer. The live one was not stopped.
    - **A hold has no reason** in the reports, only since when. The page says that going back by hand has set it.
    - **The last facts of one signal** come from a route in pulse with an index of its own, `GET /api/facts`. The console asks it only for what is in the last state.
14. **Logs and numbers.** Done on 2026-12-29, before Engram's move, because the graphs of the console need numbers from the past. `monitoring/` in `platform`, the Compose files and the entry for `logs.vyoh.gg` in `infra`. Done when a line of `hello` and one of the system log are found in Grafana, and nothing is missing after argus was away for ten minutes, but for the numbers per container, the room on the disks and the answer times of the sites: those come from pulse on argus itself, and may have a gap. A request without a key cannot write, a container of a project cannot reach the stores, and the memory is measured on both servers.

    - **The stores stood still for ten minutes** on argus. Afterwards all 840 lines that each server had written in those minutes and around them were there once, and so were all 15 numbers. Of two containers of `vyoh`, all 500 lines from the gap itself had arrived.
    - **Memory,** 20 minutes after the start: about 225 MB for the stores and Grafana on argus, and 110 to 155 MB for the collector and its filter on each server.
    - **What may not be in the logs** was searched for in the first 140,000 lines, by count only. The hits were the address of argus's own network card, and strangers who tried `..\..` behind a question mark.
    - **On the servers** nothing else got a new container, but pulse, which now knows the key of Prometheus. Pulse told that the three stores did not run and that they were back.
    - **A month in the graphs** was tried with made-up numbers on the laptop: under 0.1 seconds for each question.
    - **Built after it,** on the same evening: the routes in pulse with which the console asks, and the warning for a collector that runs and sends nothing.
    - **How fast they are:** on made-up numbers of a month, with 36 containers, each route, which asks several questions, took 0.1 to 0.4 seconds on the laptop. On argus it was at most 0.3 with the numbers of the first hours. A full month was not measured there.
15. **The old senders move.** By then Engram and vyoh.gg run on the platform (steps 9 to 21 of the move), so their backups are in the nightly round and vyoh.gg sends nothing. What is left is `/messages` in pulse, Engram's address, and its nightly jobs. Engram keeps the last result of each job in its database, and sends it again until pulse has it. The check of the walker, the program on the media server that reads Engram's library, stays until Engram reads that library itself. Done when a message and a failed job of Engram reached pulse. Then `notify.vyoh.gg` is switched off.
16. **The proof,** one evening with the owner. Pulse is stopped, argus is switched off, nginx on `vyoh` is stopped for four minutes, and the deployer on `vyoh` is stopped. Both servers lose their way to Discord. A throwaway project fails a deploy, and a night is done right away with a database that does not run. Done when each gives one message or mail that says what is wrong, and every message closes by itself.

Between steps 14 and 15, Engram and vyoh.gg move onto the platform. Step 14 needs only step 7, and can move when that suits better. Steps 1 and 2 of sign-in only touch the new folder `keycloak/`, so they can run beside this plan. Steps 3 to 5 come right after step 11, before Engram moves. Step 7 of the updates changes `launch` and `updates.yml`, so it does not run at the same time as steps 2 and 10 here.

**Other documents change with the steps:** [`starter.md`](starter.md) ("The project file", "The deploy" with the list and the status page, "Later"), [`database.md`](database.md) ("Who is told", "Later") and the README of `infra`. In `platform.md` of commonplace, the private notes on what projects share, stored logs and metrics leave the waiting list, and the console is no longer the first app that uses the auth SDK. It also counts bringing `vyoh` under the code of argus as part of the first version, which is not in this plan. `notify-hub.md`, `status-page.md` and `map.md` there describe what goes. The plan for updates gets rows for the images in `monitoring/`, and a last job in `updates.yml` that reports.

## Later

| What | When |
|---|---|
| A nightly read-only copy of all our git repos on argus, which reports to pulse | right after this, as a small job of its own |
| `git.vyoh.gg`, a page that shows those copies | when something needs it |
| Passing facts on to other projects | the first project that listens |
| A field `signals` in the project file, and an outbox in `@vyoh/server` for projects that send facts | the second project on the platform that sends one, because Engram only has to keep its last result |
| Changing the table of messages in the console: what is sent, with or without a mention, at which hours and with which text | after sign-in, as the first thing that the console can change. Pulse's database keeps only the rows that differ from the code, and the console shows which those are, with a way back and a message to try it. What pulse finds out itself can lose its mention and not its message, because other signals stay quiet then and count on it. Pulse checks a row when it is saved, and sends the text from the code when Discord refuses a changed one. After a restore, its message says that the rows are those of the copy. The change needs a key of its own at pulse. Nginx already refuses changes that come from another site. The message of the deployer on `vyoh` and the mail from outside do not go through pulse, so they stay as they are |
| Acting from the console: going back, releasing a hold | after sign-in |
| The console keeps the record of what should be live, in the place of the `deploy` branches | after that |
| `platform deploy` asks pulse how a deploy went, and stops waiting sooner | when the ten minutes become a nuisance |
| Tracking errors in the code of projects | when something needs it |
| `signIn` for a project on argus, or a demo of the console for visitors | the first one that needs it |
| `status.vyoh.gg` as an app of our own | to be discussed |
| `vyoh` under the same Ansible code as argus | a job of its own. Until then its files are put there by hand |
| Which project runs which version of our packages | once the reports to pulse name the versions |
