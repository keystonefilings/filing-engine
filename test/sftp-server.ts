import type { AddressInfo } from "node:net";
import ssh2, { type Connection, type SFTPWrapper } from "ssh2";

const { Server, utils } = ssh2;
const { STATUS_CODE } = utils.sftp;

/**
 * A small SFTP server for tests, serving files from memory. It can misbehave the way Florida's server does:
 * drop the connection after so many bytes, answer reads short, go quiet, or drop on open.
 */
export interface Behaviour {
  /** Drop the connection once this many bytes of file data have gone out on it. */
  dropAfterBytes?: number;
  /** The most bytes one read answer carries (the rest of a request is left for the client to ask again). */
  maxRead?: number;
  /** Stop answering reads (without closing) after this many bytes on the connection. */
  stallAfterBytes?: number;
  /** Drop the connection as soon as a file is opened. */
  dropOnOpen?: boolean;
  /** Drop the connection when a folder is listed. */
  dropOnList?: boolean;
}

export interface TestSftpServer {
  port: number;
  username: string;
  password: string;
  connections: number;
  close(): Promise<void>;
}

export async function startSftpServer(
  files: Record<string, { data: Buffer; mtime?: Date }>,
  /** How the n-th connection (1, 2, ...) behaves. */
  behaviour: (n: number) => Behaviour = () => ({}),
): Promise<TestSftpServer> {
  const username = "Public";
  const password = "test-only";
  const { private: hostKey } = utils.generateKeyPairSync("ed25519");
  const all = Object.entries(files).map(([p, f]) => ({ path: `/${p.replace(/^\/+/, "")}`, ...f }));
  const state = { connections: 0 };
  const sockets = new Set<Connection>();

  const server = new Server({ hostKeys: [hostKey] }, (client: Connection) => {
    const n = ++state.connections;
    const b = behaviour(n);
    sockets.add(client);
    let sent = 0;
    let dropping = false;
    const drop = () => client.end();
    client.on("error", () => undefined);
    client.on("close", () => sockets.delete(client));
    client.on("authentication", (ctx) => (ctx.method === "password" && ctx.username === username && ctx.password === password ? ctx.accept() : ctx.reject(["password"])));
    client.on("ready", () => {
      client.on("session", (acceptSession) => {
        const session = acceptSession();
        session.on("sftp", (acceptSftp) => {
          const sftp: SFTPWrapper = acceptSftp();
          const handles = new Map<string, { kind: "file"; path: string } | { kind: "dir"; path: string; listed: boolean }>();
          let next = 0;
          const handle = (h: { kind: "file"; path: string } | { kind: "dir"; path: string; listed: boolean }) => {
            const id = Buffer.from(String(next++));
            handles.set(id.toString(), h);
            return id;
          };
          sftp.on("REALPATH", (id) => sftp.name(id, [{ filename: "/", longname: "/", attrs: {} as never }]));
          sftp.on("OPENDIR", (id, dir) => {
            const d = `/${dir.replace(/^\/+|\/+$/g, "")}`;
            if (b.dropOnList) return drop();
            if (!all.some((f) => f.path.startsWith(`${d}/`))) return sftp.status(id, STATUS_CODE.NO_SUCH_FILE);
            sftp.handle(id, handle({ kind: "dir", path: d, listed: false }));
          });
          sftp.on("READDIR", (id, h) => {
            const d = handles.get(h.toString());
            if (!d || d.kind !== "dir") return sftp.status(id, STATUS_CODE.FAILURE);
            if (d.listed) return sftp.status(id, STATUS_CODE.EOF);
            d.listed = true;
            const inDir = all.filter((f) => f.path.slice(0, f.path.lastIndexOf("/")) === d.path);
            sftp.name(id, inDir.map((f) => {
              const name = f.path.slice(f.path.lastIndexOf("/") + 1);
              const mtime = Math.floor((f.mtime ?? new Date("2026-10-07T15:45:22Z")).getTime() / 1000);
              return { filename: name, longname: name, attrs: { mode: 0o100644, size: f.data.length, uid: 0, gid: 0, atime: mtime, mtime } };
            }));
          });
          sftp.on("OPEN", (id, filename) => {
            const f = all.find((x) => x.path === `/${filename.replace(/^\/+/, "")}`);
            if (!f) return sftp.status(id, STATUS_CODE.NO_SUCH_FILE);
            if (b.dropOnOpen) return drop();
            sftp.handle(id, handle({ kind: "file", path: f.path }));
          });
          sftp.on("READ", (id, h, offset, length) => {
            const f = handles.get(h.toString());
            const file = f && f.kind === "file" ? all.find((x) => x.path === f.path) : undefined;
            if (!file) return sftp.status(id, STATUS_CODE.FAILURE);
            if (dropping) return;
            if (b.stallAfterBytes !== undefined && sent >= b.stallAfterBytes) return; // never answers
            if (offset >= file.data.length) return sftp.status(id, STATUS_CODE.EOF);
            const chunk = file.data.subarray(offset, offset + Math.min(length, b.maxRead ?? length));
            if (b.dropAfterBytes !== undefined && sent + chunk.length > b.dropAfterBytes) {
              // What was already sent gets through; then the connection goes, with requests still unanswered.
              dropping = true;
              setTimeout(drop, 30);
              return;
            }
            sent += chunk.length;
            sftp.data(id, chunk);
          });
          sftp.on("CLOSE", (id, h) => { handles.delete(h.toString()); sftp.status(id, STATUS_CODE.OK); });
        });
      });
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    username,
    password,
    get connections() { return state.connections; },
    async close() {
      for (const c of sockets) c.end();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
