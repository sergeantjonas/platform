// Sends one number to Prometheus as a collector does, but with a time of our choice. The form
// is protobuf in snappy: https://prometheus.io/docs/specs/prw/remote_write_spec/

/** The size of what follows comes in front of it. */
function varint(value: number): Buffer {
  const bytes: number[] = [];
  let left = BigInt(value);
  while (left > 127n) {
    bytes.push(Number(left & 127n) | 128);
    left >>= 7n;
  }
  return Buffer.from([...bytes, Number(left)]);
}

const field = (number: number, content: Buffer | string) => {
  const bytes = Buffer.from(content as string);
  return Buffer.concat([Buffer.from([(number << 3) | 2]), varint(bytes.length), bytes]);
};

const label = (name: string, value: string) =>
  field(1, Buffer.concat([field(1, name), field(2, value)]));

/** Snappy without making anything smaller: the size, and then pieces of at most 60 bytes. */
function snappy(content: Buffer): Buffer {
  const pieces: Buffer[] = [varint(content.length)];
  for (let at = 0; at < content.length; at += 60) {
    const piece = content.subarray(at, at + 60);
    pieces.push(Buffer.from([(piece.length - 1) << 2]), piece);
  }
  return Buffer.concat(pieces);
}

/** Gives the status of the answer. */
export async function writeNumber(
  to: string,
  name: string,
  server: string,
  value: number,
  time: number,
): Promise<number> {
  const double = Buffer.alloc(9);
  double[0] = (1 << 3) | 1;
  double.writeDoubleLE(value, 1);
  const sample = field(2, Buffer.concat([double, Buffer.from([2 << 3]), varint(time)]));
  const series = Buffer.concat([label('__name__', name), label('server', server), sample]);
  const response = await fetch(to, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-protobuf',
      'content-encoding': 'snappy',
      'x-prometheus-remote-write-version': '0.1.0',
    },
    body: new Uint8Array(snappy(field(1, series))),
  });
  return response.status;
}
