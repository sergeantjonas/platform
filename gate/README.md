# The gate

The image that asks who opens a project that is only for the owner. It is [oauth2-proxy](https://github.com/oauth2-proxy/oauth2-proxy) with our settings and our own two pages. Nginx asks it for every request, and it signs people in at [Keycloak](../keycloak). How and why is in [`docs/sign-in.md`](../docs/sign-in.md), under "Projects only for the owner". It runs on both servers, from `gate/` in the private repo `infra`.

```sh
pnpm verify    # types, the image, Keycloak's image and the tests
pnpm run push  # uploads the image that verify built; the pipeline does this
```

Run these in this folder. The formatting, and the versions of Node and the tools, belong to the whole repo: see its [`README.md`](../README.md). The tests need Docker and take about a minute, with both images there. Everything they start is called `gate-test-…` or `keycloak-test-gate-…` and is removed afterwards. The pipeline runs them in the job `gate`, and after a merge the job `upload` gets that same image.

## Running it

What is the same on every server is in [`gate.cfg`](gate.cfg). The rest comes from outside:

| What                           | Holds                                                                |
| ------------------------------ | -------------------------------------------------------------------- |
| `OAUTH2_PROXY_CLIENT_ID`       | which gate it is at Keycloak: `gate-vyoh` or `gate-argus`            |
| `/run/secrets/gate-secret`     | its secret for Keycloak, the same as the deployer has                |
| `/run/secrets/gate-cookie-key` | the key of its sessions: 32 characters, made on that server          |
| `/run/secrets/gate-password`   | the emergency password, as `owner:{SHA}<the SHA-1 of it, in base64>` |

- **No line end** in the first file: the gate takes it as a part of the secret, and Keycloak then refuses it.
- **Its user is 65532,** and has to be able to read all three.
- **The password has to be long and random,** at least 32 characters. Then this fast way to store it is as good as a slow one, and somebody who tries many does not keep the gate busy.
- **Port 4180** is for nginx only. It runs with `--read-only`, without any rights and with 64 MB. There is no shell in the image, so Docker cannot ask for its health. `/ping` answers when it runs.
- **It starts without Keycloak,** and the emergency password works then too.

## What nginx has to do

The gate believes what nginx tells it, so these belong to the lock:

- **`Host`** is the address of the project, and `X-Auth-Request-Redirect` the page to go back to. The gate sends nobody to another site.
- **`Authorization` stays out** of every request to the gate. The gate would take the emergency password there too, at any address and past a limit on the form, and it writes a key that it does not know in its log.
- **Its cookies stay out** of every request to a project, up to eight, also to one that is open for everybody: it can have been closed before, and the browser then still has them.
- **Of its own addresses** a browser needs `/oauth2/sign_in`, `/oauth2/start`, `/oauth2/callback` and `/oauth2/sign_out`. `/oauth2/userinfo` says who the owner is, and nothing needs it.
- **Nginx stops waiting by itself.** When Keycloak takes a question and never answers, neither does the gate, for who has to be checked. Everybody else goes on.
- **No line end** (`%0A` or `%0D`) in what is behind the question mark of `/oauth2/callback`: the gate writes what is in `error` there in its log, and somebody could add lines of their own. For the same reason only `GET` goes there, because the gate also reads what is posted. The form of `/oauth2/sign_in` has the same fault, with the name that somebody types and with `rd`, so a line end stops both.

## What to know

- **Once an hour** it asks Keycloak whether someone is still signed in. When Keycloak says no, or the role is gone, that ends the session at once. When Keycloak cannot be reached then, it ends too, because the token of the last check is only good for five minutes.
- **The emergency password** opens one project for an hour, and is then asked again. Such a session has nothing that can be checked.
- **Opening `/oauth2/sign_in`** ends the session for that project. With Keycloak there, the next page signs in again by itself.
- **The pages** are in [`pages/`](pages/). `build.ts` puts the styles, the font and the script in the page itself. The gate could send a font file, but only with a rule that lets its address past the sign-in, and `gate.cfg` says what is wrong with that.
- **What the error page says** follows from the texts of oauth2-proxy itself. The tests go through each, so a new version that says it in other words is red. "Only for the owner" is also what somebody sees whose token was not made for this sign-in.
