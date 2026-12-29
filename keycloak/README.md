# Keycloak

The image that handles sign-in at `id.vyoh.gg`: [Keycloak](https://www.keycloak.org), its settings, and [keycloak-config-cli](https://github.com/adorsys/keycloak-config-cli), the tool that brings those in. How and why is in [`docs/sign-in.md`](../docs/sign-in.md). It runs on `vyoh`, from the Compose file in `infra`.

```sh
pnpm verify    # types, the image and the tests
pnpm run page  # Keycloak on this computer, to try the sign-in page by hand
pnpm run push  # uploads the image that verify built; the pipeline does this
```

Run these in this folder. The formatting, and the versions of Node and the tools, belong to the whole repo: see its [`README.md`](../README.md).

The tests need Docker and take about a minute. Everything they start is called `keycloak-test-…` and is removed afterwards. The image `platform-keycloak:previous`, which they update from, stays. The pipeline runs them in the job `keycloak`, and after a merge the job `upload` gets that same image. It stops when it has another id.

## Running it

The image starts Keycloak. The same image brings in the settings, in a second container that runs `/opt/settings/bring-in` and then stops. That one waits up to two minutes for a Keycloak that is still starting. It has to run after every start of Keycloak, so on the server a script in `infra` waits in that container and runs it again.

| Variable                           | Holds                                                                                                                                  | In                                   | Example                               |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------- |
| `KC_HOSTNAME`                      | the public address                                                                                                                     | Keycloak                             | `https://id.vyoh.gg`                  |
| `KC_HOSTNAME_ADMIN`                | the address of the admin page, over ssh                                                                                                | Keycloak                             | `http://localhost:2200`               |
| `KC_DB_URL`                        | where its Postgres is                                                                                                                  | Keycloak                             | `jdbc:postgresql://database:5432/app` |
| `KC_DB_USERNAME`                   | the role there                                                                                                                         | Keycloak                             | `app`                                 |
| `KC_DB_PASSWORD`                   | **secret:** the password of that role                                                                                                  | Keycloak                             | `<made on the server: database>`      |
| `KC_BOOTSTRAP_ADMIN_CLIENT_SECRET` | **secret:** the key of the settings tool. It has to be there at every start, but only the first one, on an empty database, takes it in | Keycloak                             | `<made on the server: settings>`      |
| `KEYCLOAK_CLIENTSECRET`            | **secret:** the same key                                                                                                               | the settings                         | `<made on the server: settings>`      |
| `KEYCLOAK_URL`                     | where Keycloak is, inside the server                                                                                                   | the settings                         | `http://keycloak:8080`                |
| `DEPLOYER_SECRET`                  | **secret:** the key that the deployer registers projects with                                                                          | the settings, and later the deployer | `<made on the server: deployer>`      |

Make each secret with `openssl rand -hex 24`. None of them is in this repo, in the image or in a log, and a test looks for them in the logs. Without one, the container that needs it does not start.

|           | Keycloak                                                                          | The settings                        |
| --------- | --------------------------------------------------------------------------------- | ----------------------------------- |
| Memory    | 768 MB, because the image gives Java 256 MB of heap for that                      | 256 MB                              |
| Processes | 512                                                                               |                                     |
| Files     | read-only, with a `tmpfs` on `/tmp` and one on `/opt/keycloak/data` for user 1000 | read-only, with a `tmpfs` on `/tmp` |
| Rights    | `--cap-drop ALL`, `no-new-privileges`                                             | the same                            |

The tests run it with these limits, and with the Postgres and the data that a project gets. Keycloak answers on port 8080, and `/health/ready` is on port 9000, which is not for outside. From outside, port 8080 may only be reached through nginx, because Keycloak believes what `X-Forwarded-For` and the like say.

## The sign-in page

The pages are those of Keycloak's plain theme `base`, without a template of our own. What is ours is in [`theme/`](theme/):

| File                     | Holds                                                                                         |
| ------------------------ | --------------------------------------------------------------------------------------------- |
| `theme.properties`       | which of our classes stands where                                                             |
| `page.css`               | where things stand on the page. How the parts look comes from [`packages/ui`](../packages/ui) |
| `page.js`                | picks the look, and repairs what Keycloak's pages lack for a screen reader and the keyboard   |
| `messages_en.properties` | our texts, in the place of Keycloak's                                                         |
| `build.ts`               | puts all of it in one file for the styles and one for the script                              |

The build of the image runs `build.ts`. Its files have a part of their content in their name, because a browser keeps them for a month, and Keycloak gives them another address only when its own version changes.

**The look** is that of the project that someone comes from, when it has a file in [`looks/`](looks/), and otherwise that of the platform's own pages. `page.js` finds the project in the address. [`scripts/lib/look.ts`](scripts/lib/look.ts) copies the look of a project to that folder: `copyLook` takes over only what is on its list, and refuses the rest with the reason. The fonts come from the packages of Fontsource in the `package.json` here. After a new version of one of those, copy the looks that use it again. The test that compares them says which.

**By hand:** `pnpm run page` starts Keycloak and three projects that send someone to it, with two looks that only the tests use. The first page says what there is to try. A passkey belongs to `localhost` there, so a real one works: with Touch ID, a phone or a key. Remove it afterwards in the passwords of the browser or the system.

**The tests** open every page that someone can meet, at phone and desktop size, in light and dark, in the engines of Chrome and Safari, in two looks. A third, which is only dark, is tried at phone size. The browser finds Keycloak at `https://id.vyoh.gg`, because `tests/front.ts` stands in for nginx, the certificate and the projects. A page that nobody can meet yet, such as the one for a code from an app, has our classes but no test.

## The settings

[`settings.yaml`](settings.yaml) is public, so it holds no secret and no mail address. Each run puts back what was changed by hand, takes in a new `DEPLOYER_SECRET`, and leaves accounts and the registrations of projects alone.

- **What the file does not name stays as it is.** A new setting that signing in relies on belongs in the file, also when Keycloak has that value by default.
- **A role that leaves the file is removed** by the next run, and so from every account that had it. The same goes for one that gets another name.
- **What the browser may load** is `contentSecurityPolicy`. It holds for the admin page of the realm too, which has another address and asks for its tokens at the public one. It also stops the frame that Keycloak uses to sign out of a project through the browser.
- **The page for one's own account,** `/realms/vyoh/account`, does not work with these settings: Keycloak answers its requests with 401. Nobody needs it yet.
- **One thing is not put back:** a role that someone adds by hand to the scope `roles` stays, and then it can be in the token of who has it. One that was taken away does come back. Seen with version 6.6.0 of the tool.

## A new version

The versions of Keycloak and of the tool are in the [`Dockerfile`](Dockerfile) only, with their digests. The bot of [`updates/`](../updates/) proposes newer ones. Keycloak builds its image again for a version that is out already, with newer parts of the system, and then only the digest changes.

The tests start the version from before on an empty database, make an account with a password and one with a passkey, and put the new version on that data. The version from before is the last commit with another Keycloak in the `Dockerfile`, so they need the history of the repo. The version of the tool ends with the major version of Keycloak that it is made for. The bot leaves that part alone, so a new major version of Keycloak needs it changed by hand.

Read the [upgrading guide](https://www.keycloak.org/docs/latest/upgrading/) before the merge. The server gets a new version when its digest is changed in `infra`, by hand.
