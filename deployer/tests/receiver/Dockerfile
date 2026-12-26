# A server that takes copies over SSH, with a fault built in.
ARG NODE_VERSION
FROM node:${NODE_VERSION}-trixie-slim
# Its own keys are made here too, and the one of the program that sends.
RUN apt-get update \
    && apt-get install --yes --no-install-recommends openssh-server \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /run/sshd \
    && useradd --create-home --shell /bin/sh receiver \
    && install -d -o receiver /copies \
    && ssh-keygen -q -t ed25519 -N '' -f /sender \
    && echo "restrict,command=\"/usr/local/bin/receive\" $(cat /sender.pub)" > /etc/ssh/receiver.keys
COPY receive /usr/local/bin/
ENV FAULTS=
CMD ["sh", "-c", "printf '%s' \"$FAULTS\" > /copies/.faults && chown receiver /copies/.faults && exec /usr/sbin/sshd -D -e -o AuthorizedKeysFile=/etc/ssh/receiver.keys"]
