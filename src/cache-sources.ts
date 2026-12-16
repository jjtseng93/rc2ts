// Optional separate step. The translator and import audit stay offline.
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

type Package = {name:string;version:string;source?:string;checksum?:string};
const cratesIO="registry+https://github.com/rust-lang/crates.io-index";

export async function cacheSource(root:string,pkg:Package,download:(url:string,init:RequestInit)=>Promise<Response>=fetch) {
  const {name,version,checksum,source}=pkg;
  if (source!==cratesIO || !/^[\w-]+$/.test(name) || !/^[\w.+-]+$/.test(version) ||
      !/^[a-f0-9]{64}$/.test(checksum ?? "")) throw new Error("無效的鎖定套件");
  const id=name+"-"+version;
  const target=join(root,id);
  if (existsSync(target)) return;
  const response=await download("https://static.crates.io/crates/"+name+"/"+id+".crate",{signal:AbortSignal.timeout(45000)});
  if (!response.ok) throw new Error(id+" HTTP "+response.status);
  const bytes=await response.bytes();
  if (new Bun.CryptoHasher("sha256").update(bytes).digest("hex")!==checksum) throw new Error(id+" SHA-256 不符");
  const files=await new Bun.Archive(bytes).files();
  const manifest=files.get(id+"/Cargo.toml");
  if (!manifest) throw new Error(id+" 缺少 Cargo.toml");
  const spec=Bun.TOML.parse(await manifest.text()) as {package?:Package};
  if (spec.package?.name!==name || spec.package.version!==version) throw new Error(id+" 套件資訊不符");
  mkdirSync(root,{recursive:true});
  const tmp=mkdtempSync(join(root,".source-"));
  try {
    for (const [key,file] of files) {
      if (!key.startsWith(id+"/") || key.includes("\\") || key.split("/").some(p=>!p || p===".." || p===".")) throw new Error("無效的來源路徑 "+key);
      if (file===manifest || key.endsWith(".rs")) await Bun.write(join(tmp,key.slice(id.length+1)),await file.arrayBuffer());
    }
    renameSync(tmp,target);
  } finally {
    if (existsSync(tmp)) rmSync(tmp,{recursive:true,force:true});
  }
}

if (import.meta.main) {
  const [root,report,...args]=Bun.argv.slice(2);
  const locks=args.filter(a=>!a.startsWith("--include="));
  if (!root || !report || !locks.length) throw new Error("bun src/cache-sources.ts CACHE imports.json Cargo.lock [...]");
  const {records}=await Bun.file(report).json() as {records:{status:string;detail:string}[]};
  const names=new Set(records.filter(r=>r.status==="external").map(r=>r.detail.split("::")[0]));
  for (const arg of args) if (arg.startsWith("--include=")) {
    for (const name of arg.slice("--include=".length).split(",")) names.add(name.replaceAll("-","_"));
  }
  const packages=new Map<string,Package>();
  for (const path of locks) {
    const lock=Bun.TOML.parse(await Bun.file(path).text()) as {package:Package[]};
    for (const pkg of lock.package) {
      if (pkg.source===cratesIO && names.has(pkg.name.replaceAll("-","_"))) packages.set(pkg.name+"-"+pkg.version,pkg);
    }
  }
  const queue=[...packages.values()];
  await Promise.all(Array.from({length:5},async()=>{
    while (queue.length) {
      const pkg=queue.pop()!;
      try { await cacheSource(root,pkg); }
      catch (e) { console.error(pkg.name,String(e)); process.exitCode=1; }
    }
  }));
}
