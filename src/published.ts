// Offline import evidence from a versioned rustdoc build. Never execute the
// generator or use this as a replacement for a local build's full OUT_DIR.
import { readFileSync } from "node:fs";
import { configure, groupEnd, itemEnd, rustTokens } from "./rust";

type Entry = { path:string; kind:string; line:number; end:number };
type Source = { url:string; code:string; hash:string; entries:Entry[] };
type Bundle = { name:string; version:string; crate:string; triple:string; files:Record<string,Source> };
type Rustdoc = {
  root:number; crate_version:string; target:{triple:string};
  index:Record<string,{name:string; crate_id:number; visibility:string;
    span?:{filename:string;begin:number[];end:number[]}}>;
  paths:Record<string,{path:string[];kind:string;crate_id:number}>;
};

const digest=(text:string)=>new Bun.CryptoHasher("sha256").update(text).digest("hex");
const validFile=(name:string)=>/^[\w.-]+\.rs$/.test(name);
const entities:Record<string,string>={lt:"<",gt:">",amp:"&",quot:'"',apos:"'"};

export function rustdocSource(html:string) {
  let body="",number=false,lines=0;
  new HTMLRewriter().on("pre.rust > code",{
    text(chunk) { if (!number) body+=chunk.text; }
  }).on("pre.rust > code a[data-nosnippet]",{
    element(tag) {
      if (tag.getAttribute("id")!==String(++lines)) throw new SyntaxError("rustdoc 行號不連續");
      number=true;
      tag.onEndTag(()=>{number=false;});
    }
  }).transform(html);
  if (!lines || lines!==body.replace(/\n$/,"").split("\n").length) throw new SyntaxError("rustdoc 來源不完整");
  return body.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[\da-fA-F]+);/g,(_,key:string)=>
    entities[key] ?? String.fromCodePoint(Number(key.slice(1).replace(/^x/,"0x"))));
}

export async function publishedBundle(name:string,version:string,files:string[],
  download:(url:string)=>Promise<Response>=url=>fetch(url,{signal:AbortSignal.timeout(45000)})) {
  if (!/^[\w-]+$/.test(name) || !/^[\w.+-]+$/.test(version) || !files.length || !files.every(validFile))
    throw new SyntaxError("需要套件、版本和生成的 .rs 檔名");
  async function read(url:string) {
    const response=await download(url);
    if (!response.ok || response.redirected) throw new Error(url+" HTTP "+response.status);
    return response;
  }
  const compressed=await (await read(`https://docs.rs/crate/${name}/${version}/json`)).bytes();
  const doc:Rustdoc=JSON.parse(new TextDecoder().decode(Bun.zstdDecompressSync(compressed)));
  const crate=doc.index[doc.root].name,triple=doc.target.triple;
  if (doc.crate_version!==version || !/^\w+$/.test(crate) || !/^[\w.-]+$/.test(triple))
    throw new SyntaxError("rustdoc 版本或目標不符");
  const result:Bundle={name,version,crate,triple,files:{}};
  for (const file of new Set(files)) {
    const locations=new Set<string>(),entries:Entry[]=[];
    for (const [id,item] of Object.entries(doc.index)) {
      const span=item.span, info=doc.paths[id];
      if (!span?.filename.endsWith("/out/"+file) || item.crate_id!==0 || item.visibility!=="public" ||
          info?.crate_id!==0 || info.path[0]!==crate || info.path.at(-1)!==item.name ||
          !["enum","trait","struct"].includes(info.kind)) continue;
      locations.add(span.filename);
      entries.push({path:info.path.join("::"),kind:info.kind,line:span.begin[0],end:span.end[0]});
    }
    const [location]=locations;
    if (locations.size!==1 || !/^\/[\w./-]+$/.test(location) || location.split("/").includes(".."))
      throw new SyntaxError("無法唯一定位 "+file);
    const url=`https://docs.rs/${name}/${version}/src/${crate}${location}.html`;
    const code=rustdocSource(await (await read(url)).text());
    result.files[file]={url,code,hash:digest(code),entries};
  }
  return result;
}

export function publishedIndex(paths:readonly string[],shared:readonly string[]) {
  const sources=new Map<string,{source:Source;triple:string}>();
  for (const path of paths) {
    const bundle:Bundle=JSON.parse(readFileSync(path,"utf8"));
    for (const [name,source] of Object.entries(bundle.files)) {
      const key=bundle.name+"-"+bundle.version+"/"+name;
      if (!validFile(name) || sources.has(key) || digest(source.code)!==source.hash ||
          !source.url.startsWith(`https://docs.rs/${bundle.name}/${bundle.version}/src/${bundle.crate}/`) ||
          !source.url.endsWith("/out/"+name+".html")) throw new SyntaxError("無效或重複的生成來源 "+key);
      sources.set(key,{source,triple:bundle.triple});
    }
  }
  for (const file of shared) if (!sources.has(file)) throw new SyntaxError("缺少共用生成來源 "+file);
  return (key:string,path:string,kind:string,cfg:ReadonlySet<string>)=>{
    const item=sources.get(key);
    if (!item) return;
    const {source,triple}=item;
    const [arch,,os,env]=triple.split("-");
    const local=cfg.has("target_arch="+arch) && cfg.has("target_os="+os) && cfg.has("target_env="+env);
    if (!local && !shared.includes(key)) return;
    const matches=source.entries.filter(e=>e.path===path && e.kind===kind);
    if (!matches.length) return;
    const [{line,end}]=matches;
    const lines=source.code.split("\n");
    if (matches.length!==1 || !Number.isInteger(line) || !Number.isInteger(end) || line<1 || end<line || end>lines.length) throw new SyntaxError("無效的生成位置 "+path);
    const tokens=rustTokens(lines.slice(line-1,end).join("\n"));
    const name=path.split("::").at(-1)!;
    if (tokens[0]!=="pub" || tokens[1]!==kind || tokens[2]!==name || itemEnd(tokens,0)!==tokens.length)
      throw new SyntaxError("rustdoc 宣告不符 "+path);
    // Tag just the item at the published span before cfg selection. Another
    // declaration with the same name in a different branch cannot validate it.
    const offsets:number[]=[];
    const full=rustTokens(source.code,false,offsets);
    const start=lines.slice(0,line-1).reduce((n,s)=>n+s.length+1,0);
    const at=offsets.indexOf(start+lines[line-1].search(/\S/));
    if (at<0 || !tokens.every((t,i)=>full[at+i]===t)) throw new SyntaxError("生成位置不符 "+path);
    const marker="@published";
    full[at+2]=marker;
    const active=configure(full,cfg,true);
    for (let i=0;i<active.length;i++) {
      if (["(","[","{"].includes(active[i])) { i=groupEnd(active,i)-1; continue; }
      if (active[i]==="pub" && active[i+1]===kind && active[i+2]===marker) {
        active[i+2]=name;
        return {tokens:active.slice(i,itemEnd(active,i)),detail:source.url+"#"+line+"-"+end,shared:!local};
      }
    }
    return null; // Known declaration, but not available in the requested cfg.
  };
}

if (import.meta.main) {
  const [name,version,...files]=Bun.argv.slice(2);
  console.log(JSON.stringify(await publishedBundle(name,version,files)));
}
