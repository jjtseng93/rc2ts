import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { publishedBundle, publishedIndex, rustdocSource } from "../src/published";
import { moduleIndex } from "../src/modules";
import { translate } from "../src/translate";

const code='pub enum Code { Open, Close }';
const html=(s:string)=>'<pre class="rust"><code><span><a id="1" data-nosnippet>1</a>'+s+'</span>\n</code></pre>';
const key='data-1.0.0/codes.rs';
const path='data::codes::Code';
function bundle(src=code,version="1.0.0") {
  const doc={root:1,crate_version:version,target:{triple:"x86_64-unknown-linux-gnu"},
    index:{1:{name:"data"},2:{crate_id:0,name:"Code",visibility:"public",
      span:{filename:"/target/build/data/out/codes.rs",begin:[1,1],end:[1,30]}}},
    paths:{2:{crate_id:0,path:path.split("::"),kind:"enum"}}};
  return publishedBundle("data","1.0.0",["codes.rs"],async url=>url.endsWith("/json")
    ? new Response(new Uint8Array(Bun.zstdCompressSync(JSON.stringify(doc)))) : new Response(html(src)));
}

test("rustdoc source preserves escaped syntax, Unicode and digits and rejects missing lines",async()=>{
  expect(rustdocSource(html('123 &amp;lt; &lt;T&gt; &#39; 中文&#x1F600;'))).toBe("123 &lt; <T> ' 中文😀\n");
  expect(()=>rustdocSource(html(code).replace('id="1"','id="2"'))).toThrow("行號");
  await expect(bundle(code,"1.0.1")).rejects.toThrow("版本");
});

test("generated imports need matching generator, package, path, kind, source and target",async()=>{
  const root=mkdtempSync(join(tmpdir(),"rc2ts-docs-"));
  try {
    const file=join(root,"published.json");
    const data=await bundle();
    await Bun.write(file,JSON.stringify(data));
    const cfg=new Set(["target_arch=x86_64","target_os=linux","target_env=gnu"]);
    const arm=new Set(["target_arch=aarch64","target_os=linux","target_env=gnu"]);
    const proof=publishedIndex([file],[]);
    expect(proof(key,path,"enum",cfg)?.shared).toBe(false);
    expect(proof(key,path,"enum",arm)).toBeUndefined();
    expect(proof(key,path,"struct",cfg)).toBeUndefined();
    expect(proof(key,"data::elsewhere::Code","enum",cfg)).toBeUndefined();
    expect(proof("data-1.0.1/codes.rs",path,"enum",cfg)).toBeUndefined();
    expect(()=>publishedIndex([file],["data-1.0.0/unknown.rs"])).toThrow("缺少");
    const src=join(root,"compiler"),out=join(root,"output"),dep=join(root,"data"),writer=join(root,"writer");
    const main=join(src,"src/lib.rs");
    const pkg=(name:string)=>'[package]\nname="'+name+'"\nversion="1.0.0"\nedition="2024"\n';
    await Bun.write(join(src,"Cargo.toml"),pkg("demo")+'[dependencies]\ndata="1"');
    await Bun.write(main,'use data::codes::Code; use data::codes::Code::Open;');
    await Bun.write(join(dep,"Cargo.toml"),pkg("data")+'[build-dependencies]\nwriter="1"');
    await Bun.write(join(dep,"src/lib.rs"),'pub mod codes;');
    await Bun.write(join(dep,"src/codes.rs"),'include!(concat!(env!("OUT_DIR"),"/codes.rs"));');
    await Bun.write(join(dep,"build.rs"),'fn main(){writer::generate(env::var("OUT_DIR"));}');
    await Bun.write(join(writer,"Cargo.toml"),pkg("writer"));
    await Bun.write(join(writer,"src/lib.rs"),'mod gen; pub fn generate(dir:Path){gen::write("codes.rs",dir);}');
    await Bun.write(join(writer,"src/gen.rs"),'pub fn write(name:&str,dir:Path){let mut fmt=Formatter::new(); emit(&mut fmt); fmt.write(name,dir);} fn emit(f:&mut Formatter){f.add_block("pub enum Code",|f|{});}');
    const index=(flags:Set<string>,sharedOutputs:string[]=[])=>moduleIndex(src,out,flags,undefined,undefined,[dep,writer],undefined,undefined,undefined,{published:[file],sharedOutputs});
    expect(index(cfg).audit().records.map(r=>r.status)).toEqual(["published","published"]);
    expect(index(arm).audit().records.map(r=>r.status)).toEqual(["inferred","unresolved"]);
    const shared=index(arm,[key]);
    const span={filename:"codes.rs",location:data.files["codes.rs"].url+"#1-1"};
    const selected=["data","codes","Code","Open"];
    expect(index(cfg).resolvePath(main,selected)?.generatedSource).toEqual({...span,kind:"published"});
    expect(shared.resolvePath(main,selected)?.generatedSource).toEqual({...span,kind:"shared-published"});
    expect(index(arm).resolvePath(main,["data","codes","Code"])?.generatedSource).toBeUndefined();
    expect(shared.audit().records.map(r=>r.status)).toEqual(["shared-published","shared-published"]);
    expect(()=>translate("use data::codes::Code;",shared.target(main),shared.resolver(main,shared.target(main),()=>""))).toThrow("生成檔");
    await Bun.write(join(writer,"src/gen.rs"),"");
    expect(index(cfg).audit().records.map(r=>r.status)).toEqual(["unresolved","unresolved"]);
    const conditional=await bundle();
    const source=conditional.files["codes.rs"];
    source.code='#[cfg(target_arch="x86_64")]\n'+code+'\n#[cfg(target_arch="aarch64")]\npub enum Code { Different }\n';
    source.hash=new Bun.CryptoHasher("sha256").update(source.code).digest("hex");
    source.entries[0].line=source.entries[0].end=2;
    await Bun.write(file,JSON.stringify(conditional));
    const conditionalProof=publishedIndex([file],[key]);
    expect(conditionalProof(key,path,"enum",arm)).toBeNull();
    expect(conditionalProof(key,path,"enum",cfg)?.tokens).toContain("Open");
    await Bun.write(file,JSON.stringify(await bundle("pub enum Missing { Open }")));
    expect(()=>publishedIndex([file],[])(key,path,"enum",cfg)).toThrow("宣告不符");
    data.files["codes.rs"].code="pub trait Wrong {}";
    await Bun.write(file,JSON.stringify(data));
    expect(()=>publishedIndex([file],[])).toThrow("無效");
  } finally {
    rmSync(root,{recursive:true,force:true});
  }
});
