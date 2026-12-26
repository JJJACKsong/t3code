import * as NodeModule from "node:module";

const requireNative = NodeModule.createRequire(import.meta.url);

// HOST_VM_INFO64 counts speculative pages in free_count, unlike vm_stat's printed free total.
export function darwinMemoryReader(): () => number | null {
  try {
    const native = requireNative("koffi") as typeof import("koffi");
    const lib = native.load("/usr/lib/libSystem.B.dylib");
    const self = lib.func("uint32 mach_host_self()");
    const task = native.decode(lib.symbol("mach_task_self_"), "uint32") as number;
    const release = lib.func("int mach_port_deallocate(uint32, uint32)");
    const read = lib.func("int host_statistics64(uint32, int, void *, uint32 *)");
    const pageSize = Number(lib.func("int getpagesize()")());
    const stats = Buffer.alloc(256),
      count = Buffer.alloc(4);
    const sample = () => {
      const host = self();
      try {
        count.writeUInt32LE(stats.length / 4);
        if (read(host, 4, stats, count) !== 0 || count.readUInt32LE() < 3) return null;
        return (stats.readUInt32LE(0) + stats.readUInt32LE(8)) * pageSize;
      } finally {
        release(task, host);
      }
    };
    return () => {
      try {
        return sample();
      } catch {
        return null;
      }
    };
  } catch {
    return () => null;
  }
}
