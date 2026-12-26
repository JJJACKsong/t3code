import * as NodeModule from "node:module";
import { unavailable, type Swap } from "./Swap.ts";

const requireNative = NodeModule.createRequire(import.meta.url);
type Native = typeof import("koffi");

function macReader(native: Native) {
  const sysctl = native
    .load("/usr/lib/libSystem.B.dylib")
    .func("int sysctlbyname(const char *, void *, size_t *, void *, size_t)");
  // Darwin's xsw_usage starts with total, available and used, each a uint64 byte count.
  const data = Buffer.alloc(32);
  const length = Buffer.alloc(8);
  return (): Swap => {
    length.writeBigUInt64LE(32n);
    if (sysctl("vm.swapusage", data, length, null, 0) !== 0 || length.readBigUInt64LE() < 24n)
      return unavailable;
    return {
      swapTotal: Number(data.readBigUInt64LE()),
      swapUsed: Number(data.readBigUInt64LE(16)),
    };
  };
}

function windowsReader(native: Native) {
  const kernel = native.load("kernel32.dll");
  const system = Buffer.alloc(64);
  kernel.func("void GetSystemInfo(void *)")(system);
  const pageSize = system.readUInt32LE(4);
  const fileInfo = native.struct({
    size: "uint32",
    reserved: "uint32",
    total: "size_t",
    used: "size_t",
    peak: "size_t",
  });
  const callback = native.proto("int", ["void *", "void *", "void *"]);
  const enumerate = kernel.func("K32EnumPageFilesW", "int", [native.pointer(callback), "void *"]);
  return (): Swap => {
    let total = 0,
      used = 0;
    const ok = enumerate((_context: unknown, info: bigint) => {
      const record = native.decode(info, fileInfo) as { total: number; used: number };
      total += Number(record.total);
      used += Number(record.used);
      return 1;
    }, null);
    return ok && pageSize
      ? { swapTotal: total * pageSize, swapUsed: used * pageSize }
      : unavailable;
  };
}

// Resolve the bundled native module once. A stripped-down installation can still use foreground probes.
export function nativeSwapReader(platform: NodeJS.Platform) {
  if (platform !== "darwin" && platform !== "win32") return () => unavailable;
  try {
    const native = requireNative("koffi") as Native;
    const read = platform === "darwin" ? macReader(native) : windowsReader(native);
    return () => {
      try {
        return read();
      } catch {
        return unavailable;
      }
    };
  } catch {
    return () => unavailable;
  }
}
