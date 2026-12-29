# Monitoring

Collects the logs and the numbers of both servers, keeps them on `vyoh-argus`, and shows them at `logs.vyoh.gg`. Why it is built like this is in [`docs/pulse.md`](../docs/pulse.md#logs-and-numbers). How it runs on the servers, with its keys and its nginx entry, is in `infra`.

| Folder                     | Image                | Holds                                                                                                   |
| -------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------- |
| [`collector/`](collector/) | `platform-collector` | what a server sends, and what it leaves out: [Alloy](https://grafana.com/docs/alloy/) and its settings  |
| [`filter/`](filter/)       | `platform-filter`    | HAProxy, which lets the collector ask Docker for the lists of containers and networks, and nothing else |
| [`numbers/`](numbers/)     | `platform-numbers`   | Prometheus, which also gets the numbers of the containers from pulse                                    |
| [`grafana/`](grafana/)     | `platform-grafana`   | Grafana with both stores and its pages                                                                  |
| [`images/`](images/)       |                      | names VictoriaLogs, which runs as it is                                                                 |

```sh
pnpm verify  # types, the images, and all of it together with the limits of the servers
```

The tests need Docker, and take one to two minutes. Everything that keeps running meanwhile has `monitoring-test-` in its name, and all of it is removed afterwards.

## What leaves a server

- **The log of every container,** but not that of Engram's web container, which is a list of visits. A line has the labels `server`, `project` and `container`, with the names that pulse uses.
- **The system log,** without the lines of `sudo` and Ansible, because those have whole commands in them. Its label is `program`.
- **Numbers of the server,** once a minute: load, processor, memory, disk and network. The room on the disk comes from pulse, because the collector would have to see the whole disk for it.

Addresses, names that somebody typed to sign in, mail addresses, keys and what is behind the question mark of a request are masked before a line is sent. The rules are in [`config.alloy`](collector/config.alloy). They know the forms that our programs write today. A project that writes something personal in another form needs a rule there, and a line in the test.

A container that is removed within about 15 seconds after its start is not in the logs.

## Changing Grafana's pages

They are files in [`grafana/pages/`](grafana/pages/), and what someone changes in Grafana is gone at its next start. So change a page there, choose "Export" and then its JSON, and put that in the file. `pnpm verify` asks for everything that is on them.

## When the stores are away

The collector tries again without end. Logs wait in Docker and in the system log, and numbers wait in the collector for 8 hours. Prometheus takes them until then. Two things are lost:

- **What the stores refuse with a 4xx.** The collector then drops what it sent.
- **What waited,** lines and numbers, when the collector is itself restarted while the stores are away. Alloy's queue on disk for logs is experimental, and it also lost lines in a trial (1.23.0, 2026-12-29).

A container that writes more than Docker keeps in one file (10 MB) before the collector reads on loses the oldest part. A collector that is killed, and not stopped, sends the last 10 seconds again.
