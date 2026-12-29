import {read} from "./choice-head";
import {resolve} from "node:path";
import {item,parts,top} from "./fragment";
import {recordDeclarations} from "./record-index";
import {scanProjection} from "./utf8-scan";
import {configure,hostCfg,groupEnd,rustTokens} from "./rust";
import {checkSimilarity} from "./similarity";
import type {RecordScope} from "./record-index";
import {modulePath} from "./modules";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的來源檔語法 "+t.slice(0,30).join(" "));
}

function fields(b:Tokens) {
  return parts(b).map(p=>{
    check(p[0]==="pub" && p[2]===":",p);
    return p[1]+": "+p.slice(3).join("").replace("Option<Arc<String>>","string");
  });
}

function expr(t:Tokens) {
  const raw=t.join("");
  if(raw==="Some(Arc::new(src))")return "src.str";
  if(raw==="StableSourceFileId::from_filename_in_current_crate(&name)")return "StableSourceFileId.from_filename_in_current_crate(name)";
  if(raw==="u32::try_from(src.len()).map_err(|_|OffsetOverflowError)?")return "u32.try_from(Buffer.byteLength(src.str))";
  check(t.every(v=>/^(?:[\w.]+|::|[-+()<>=]|==|&&)$/.test(v)),t);
  return raw.replaceAll("::",".").replaceAll(".to_u32()","").replaceAll(".0","")
    .replaceAll("Self.","SourceFile.").replaceAll("=="," === ")
    .replaceAll("&&"," && ").replace(/([+\-])/g," $1 ");
}

function constructorMethod(impl:Tokens,selected:Set<string>,source:string[]) {
  const {head,body:b}=item(impl,"fn","new"),open=top(head,"("),end=groupEnd(head,open);
  const args=parts(head.slice(open+1,end-1));
  read(head.slice(open+1,end-1),"name:FileName,mut src:String,hash_kind:SourceFileHashAlgorithm,checksum_hash_kind:Option<SourceFileHashAlgorithm>,");
  const start=b.indexOf("unnormalized_source_len")-1,stop=b.indexOf("lines")-2;
  const init=top(b,"Ok",stop),members=parts(b.slice(init+4,-2)).filter(p=>selected.has(p[0]));
  check(b[start]==="let" && b[stop]==="let" && b.slice(init,init+4).join("")==="Ok(SourceFile{" &&
    members.map(p=>p[0]).join()===[...selected].join(),b);
  read(b.slice(0,start),`let src_hash=SourceFileHash::new_in_memory(hash_kind,src.as_bytes());
    let checksum_hash=checksum_hash_kind.map(|checksum_hash_kind|{
      if checksum_hash_kind==hash_kind{src_hash}else{SourceFileHash::new_in_memory(checksum_hash_kind,src.as_bytes())}
    });`);
  source.push(head.slice(0,open+1).join(" ")+args.map(p=>p.join(" ")).join(",")+head.slice(end-1).join(" ")+
    " { "+b.slice(0,init).join(" ")+" Ok(SourceFile { "+members.map(p=>p.join(" ")).join(",")+", }) }");
  const code=["    public static new(name: FileName, input: string, hash_kind?: SourceFileHashAlgorithm, checksum_hash_kind?: SourceFileHashAlgorithm): SourceFile {",
    "        let src = {str: input};",
    "        let src_hash = hash_kind === undefined ? undefined : SourceFileHash.new_in_memory(hash_kind,src.str);",
    "        let checksum_hash = checksum_hash_kind === undefined ? undefined :",
    "            checksum_hash_kind === hash_kind ? src_hash : SourceFileHash.new_in_memory(checksum_hash_kind,src.str);"];
  for(let i=start;i<stop;) {
    if(b[i]==="let") {
      const semi=top(b,";",i),rhs=b.slice(i+3,semi);
      if(rhs.join("")==="normalize_src(&mutsrc)")code.push("        let normalized_pos = normalize_src(src);");
      else code.push("        let "+b[i+1]+" = "+expr(rhs)+";");
      i=semi+1;
    } else {
      const block=top(b,"{",i),after=groupEnd(b,block);
      check(b[i]==="if" && b.slice(block+1,after-1).join("")==="returnErr(OffsetOverflowError);",b.slice(i));
      code.push("        if ("+expr(b.slice(i+1,block))+") return Err(OffsetOverflowError);");
      i=after;
    }
  }
  check(b.slice(stop,init).join("")==="let(lines,multibyte_chars)=analyze_source_file::analyze_source_file(&src);",b.slice(stop,init));
  check(members.find(p=>p[0]==="lines")?.join("")==="lines:FreezeLock::frozen(SourceFileLines::Lines(lines))",b);
  code.push("        let { _0: lines, _1: multibyte_chars } = analyze_source_file.analyze_source_file(src.str);");
  code.push("        return new SourceFile("+members.map(p=>
    expr(p.length===1?p:p.slice(2))).join(", ")+");","    }");
  return code;
}

function method(m:ReturnType<typeof item>) {
  const {head,body}=m,open=top(head,"("),end=groupEnd(head,open);
  const args=parts(head.slice(open+1,end-1));
  check(args.shift()?.join("")==="&self",head);
  const code=["    public "+head[2]+"("+args.map(p=>p.join("")).join(", ")+"): "+
    head.slice(end+1).join("").replace("bool","boolean")+" {","        let self = this;"];
  let start=0;
  if(body[0]==="let" && body[1]==="pos") {
    const semi=top(body,";");
    code.push("        pos = "+expr(body.slice(3,semi))+";");
    start=semi+1;
  }
  if(body[start]==="let") {
    const block=top(body,"{",start),after=groupEnd(body,block);
    const match=body.slice(start,block).join("");
    check(match.startsWith("letdiff=matchself.normalized_pos.binary_search_by(|np|") &&
      body.slice(block+1,after-1).join("")==="Ok(i)=>self.normalized_pos[i].diff,Err(0)=>0,Err(i)=>self.normalized_pos[i-1].diff,",body);
    const test=match.slice(match.indexOf("|np|")+4).match(/^(.+)\.cmp\(&(\w+)\)\)$/);
    check(test,body);
    code.push("        let i = self.normalized_pos.binary_search_by(np => cmp("+test[1].replace(".0","")+", "+test[2]+"));",
      "        let diff = i >= 0 ? self.normalized_pos.at(i).diff : i === -1 ? 0 : self.normalized_pos.at(-i - 2).diff;");
    start=after+1;
  }
  return [...code,"        return "+expr(body.slice(start))+";","    }"];
}

function normalize(t:Tokens,source:string[]) {
  const norm=item(t,"fn","normalize_src"),bom=item(t,"fn","remove_bom"),lines=item(t,"fn","normalize_newlines");
  const b=lines.body;
  const tail=top(b,"fn"),loop=top(b,"loop"),block=loop+1,after=groupEnd(b,block);
  const find=item(b,"fn","find_crlf"),cr=item(b,"fn","find_cr");
  check(cr.body.at(-2)==="b'\\r'" && find.body.includes("b'\\n'"),b.slice(tail));
  source.push(norm.tokens.join(" "),bom.tokens.join(" "),lines.head.join(" ")+" { "+b.slice(0,tail).join(" ")+" }");
  const marker=bom.body[5],drain=bom.body.indexOf("drain");
  check(marker==="'\\u{feff}'" && bom.body[drain+3]==="3",bom.body);
  const gap=b.indexOf("gap_len"),cursor=b.indexOf("cursor");
  const inc=b.indexOf("gap_len",b.indexOf("cursor",block)+6);
  const push=b.indexOf("push",block),fields=parts(b.slice(push+4,groupEnd(b,push+3)-1));
  check(b.slice(inc,inc+3).join("")==="gap_len+=" && b.slice(push,push+4).join("")==="push(NormalizedPos{" &&
    fields[0][0]==="pos" && fields[1][0]==="diff" && b[after]==="let",b.slice(inc));
  const calls=parts(norm.body,";").slice(1,-1);
  check(calls.every(c=>c.slice(1).join("")==="(src,&mutnormalized_pos)"),norm.body);
  return ["function normalize_src(src: MutString) {","    let normalized_pos = new Vec<NormalizedPos>();",
    ...calls.map(c=>"    "+c[0]+"(src, normalized_pos);"),
    "    return normalized_pos;","}","",
    "function remove_bom(src: MutString, normalized_pos: Vec<NormalizedPos>) {",
    "    if (src.str.startsWith("+marker+")) {","        src.str = src.str.slice(1);",
    "        normalized_pos.push({pos: RelativeBytePos.from_u32(0), diff: "+bom.body[drain+3]+"});","    }","}","",
    "export function normalize_newlines(src: MutString, normalized_pos: Vec<NormalizedPos>) {",
    "    if (!src.str.includes('\\r')) return;","    let buf = src.str;",
    "    let gap_len = "+b[gap+2]+";","    let tail = buf;","    let cursor = "+b[cursor+2]+";",
    "    let original_gap = normalized_pos.last()?.diff ?? 0;","    for (;;) {",
    "        let idx = tail.indexOf('\\r\\n', gap_len);","        if (idx === -1) idx = tail.length;",
    "        let byte_len = Buffer.byteLength(tail.slice(gap_len, idx));","        tail = tail.slice(idx - gap_len);",
    "        if (tail.length === gap_len) break;","        cursor += byte_len;",
    "        gap_len += "+b[inc+3]+";","        normalized_pos.push({pos: "+expr(fields[0].slice(2))+
      ", diff: "+expr(fields[1].slice(2,-2)).replace("gap_len","(gap_len as u32)")+"});","    }",
    "    let new_len = buf.length - gap_len;","    src.str = buf.replaceAll('\\r\\n', '\\n');","    assert(src.str.length === new_len);","}"];
}

export async function sourceFileFragment(input?:string) {
  const path="rustc_span/src/lib",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text());
  const scan=await Bun.file(resolve(import.meta.dir,"../compiler/rustc_span/src/analyze_source_file.rs")).text();
  const cfg=hostCfg(),module=(row:Tokens)=>recordDeclarations(configure(row,cfg));
  return {target,...renderSource(module(t),module(rustTokens(scan)),path,modulePath(target,resolve(import.meta.dir,"source")))};
}

// Both the standalone generator and the tree resolver validate the same
// definitions. The latter uses its own crate and active cfg, even in a
// fresh destination where none of the fragments have been written yet.
export function renderSource(lib:ReturnType<RecordScope["source"]>,scan:ReturnType<RecordScope["source"]>,path:string,runtime:string) {
  const t=lib.tokens,def=item(t,"struct","SourceFile"),impl=item(t,"impl","SourceFile");
  const pos=item(t,"struct","NormalizedPos"),multi=item(t,"struct","MultiByteChar");
  const projection=scanProjection(scan,lib,"analyze_source_file");
  const selected=new Set(["name","src","src_hash","checksum_hash","start_pos","normalized_source_len","unnormalized_source_len","lines","multibyte_chars","normalized_pos","stable_id"]);
  const lines=item(t,"enum","SourceFileLines");
  const algorithm=item(t,"enum","SourceFileHashAlgorithm"),hash=item(t,"struct","SourceFileHash");
  read(algorithm.body,"Md5,Sha1,Sha256,Blake3,");
  read(hash.body,"pub kind:SourceFileHashAlgorithm,value:[u8;32],");
  const memory=item(item(t,"impl","SourceFileHash").body,"fn","new_in_memory");
  read(memory.body,`let mut hash=SourceFileHash{kind,value:Default::default()};
    let len=hash.hash_len();let value=&mut hash.value[..len];let data=src.as_ref();
    match kind{ SourceFileHashAlgorithm::Md5=>{value.copy_from_slice(&Md5::digest(data));}
    SourceFileHashAlgorithm::Sha1=>{value.copy_from_slice(&Sha1::digest(data));}
    SourceFileHashAlgorithm::Sha256=>{value.copy_from_slice(&Sha256::digest(data));}
    SourceFileHashAlgorithm::Blake3=>value.copy_from_slice(blake3::hash(data).as_bytes()), };
    hash`);
  check(parts(lines.body).some(p=>p.join("")==="Lines(Vec<RelativeBytePos>)"),lines.body);
  const members=parts(def.body).filter(p=>selected.has(p[1])).flatMap(p=>[...p,","]);
  const size=impl.body.slice(0,top(impl.body,";")+1);
  check(size.slice(0,-2).join("")==="constMAX_FILE_SIZE:u32=u32::MAX-",size);
  const moduleDecl=t.findIndex((id,i)=>id==="mod"&&t[i+1]==="analyze_source_file"&&t[i+2]===";");
  check(moduleDecl>=0,["mod","analyze_source_file"]);
  const len=item(item(t,"impl","SourceFileHash").body,"fn","hash_len");
  read(len.body,"match self.kind {SourceFileHashAlgorithm::Md5=>16,SourceFileHashAlgorithm::Sha1=>20,SourceFileHashAlgorithm::Sha256|SourceFileHashAlgorithm::Blake3=>32,}");
  const bytes=item(item(t,"impl","SourceFileHash").body,"fn","hash_bytes");
  read(bytes.tokens,"pub fn hash_bytes(&self)->&[u8]{let len=self.hash_len();&self.value[..len]}");
  const digest=memory.tokens.slice(0,memory.tokens.indexOf("Blake3")-2);
  const source=[t.slice(moduleDecl,moduleDecl+3).join(" "),algorithm.tokens.join(" "),hash.tokens.join(" "),"impl SourceFileHash {",digest.join(" ")+" }; hash}",bytes.tokens.join(" "),len.tokens.join(" "),"}",multi.tokens.join(" "),pos.tokens.join(" "),def.head.join(" ")+" { "+members.join(" ")+" }",impl.head.join(" ")+" {",size.join(" ")];
  const out=['import * as analyze_source_file from "./analyze_source_file";','import {Option, FileName, BytePos, RelativeBytePos, StableSourceFileId, u32, Vec, OffsetOverflowError, cmp, Err, MutString, CharPos, usize, u8, assert, FreezeLock, SourceFileLines, Range, partition_point} from '+JSON.stringify(runtime)+';',"",
    "export enum SourceFileHashAlgorithm { Md5, Sha1, Sha256, Blake3 }",
    "export class SourceFileHash {",
    "    private constructor(readonly kind: SourceFileHashAlgorithm, private readonly value=new ArrayBuffer(32)){}",
    "    static new_in_memory(kind: SourceFileHashAlgorithm, src: string): SourceFileHash {",
    "        let hash = new SourceFileHash(kind);",
    "        let len = hash.hash_len();",
    "        let value = new Uint8Array(hash.value,0,len);",
    "        let data = src;",
    "        switch(kind){",
    "            case SourceFileHashAlgorithm.Md5:Bun.MD5.hash(data,value);break;",
    "            case SourceFileHashAlgorithm.Sha1:Bun.SHA1.hash(data,value);break;",
    "            case SourceFileHashAlgorithm.Sha256:Bun.SHA256.hash(data,value);break;",
    '            default:throw RangeError("unsupported source hash algorithm");',
    "        }",
    "        return hash;",
    "    }",
    "    public hash_bytes():Readonly<Uint8Array>{",
    "        let self=this;",
    "        let len=self.hash_len();",
    "        return new Uint8Array(self.value,0,len);",
    "    }",
    "    hash_len(){",
    "        switch(this.kind){",
    "            case SourceFileHashAlgorithm.Md5:return 16;",
    "            case SourceFileHashAlgorithm.Sha1:return 20;",
    "            case SourceFileHashAlgorithm.Sha256:case SourceFileHashAlgorithm.Blake3:return 32;",
    "        }",
    "    }","}","",
    "export interface MultiByteChar { "+fields(multi.body).join(", ")+" }",
    "export interface NormalizedPos { "+fields(pos.body).join(", ")+" }","",
    "export class SourceFile {","    static get MAX_FILE_SIZE() { return u32.MAX - "+size.at(-2)+"; }",
    "    constructor("+fields(members).map(f=>(f.startsWith("lines:")?"public readonly ":"public ")+f.replace("src_hash: SourceFileHash","src_hash: Option<SourceFileHash>").replace("Vec<MultiByteChar>","Array<MultiByteChar>")).join(", ")+") {}",
    ...constructorMethod(impl.body,selected,source)];
  for(const name of ["absolute_position","relative_position","end_position","contains","is_empty","original_relative_byte_pos","normalized_byte_pos"]) {
    const m=item(impl.body,"fn",name);
    source.push(m.tokens.join(" "));
    out.push("",...method(m));
  }
  // Source files produced here already have the frozen Lines arm.
  const frozen=item(impl.body,"fn","lines");
  const first="pubfnlines(&self)->&[RelativeBytePos]{ifletSome(SourceFileLines::Lines(lines))=self.lines.get(){return&lines[..];}";
  check(frozen.tokens.join("").startsWith(first),frozen.tokens);
  const arm=groupEnd(frozen.body,top(frozen.body,"{"));
  source.push(frozen.head.join(" ")+" { "+frozen.body.slice(0,arm).join(" ")+" }");
  const lookup=item(impl.body,"fn","lookup_line"),bounds=item(impl.body,"fn","line_bounds");
  check(lookup.tokens.join("")==="pubfnlookup_line(&self,pos:RelativeBytePos)->Option<usize>{self.lines().partition_point(|x|x<=&pos).checked_sub(1)}",lookup.tokens);
  check(bounds.tokens.join("")==="pubfnline_bounds(&self,line_index:usize)->Range<BytePos>{"+
    "ifself.is_empty(){returnself.start_pos..self.start_pos;}letlines=self.lines();assert!(line_index<lines.len());"+
    "ifline_index==(lines.len()-1){self.absolute_position(lines[line_index])..self.end_position()}"+
    "else{self.absolute_position(lines[line_index])..self.absolute_position(lines[line_index+1])}}",bounds.tokens);
  source.push(lookup.tokens.join(" "),bounds.tokens.join(" "));
  // Keep the public frozen table intact. Bun can specialize binary search
  // on the densely packed copy created at the first line lookup.
  out.push("",`    private starts: readonly RelativeBytePos[] | null = null;
    public line_starts() {
        return this.starts ??= [...this.lines.Lines];
    }
    public lookup_line(pos: RelativeBytePos): usize | null {
        return partition_point(this.line_starts(), x => x <= pos).checked_sub(1);
    }

    public line_bounds(line_index: usize): Range<BytePos> {
        let self = this;
        if (self.is_empty()) return Range(self.start_pos, self.start_pos);
        let lines = self.line_starts();
        assert(line_index < lines.length);
        if (line_index === lines.length - 1) {
            return Range(self.absolute_position(lines[line_index]), self.end_position());
        } else {
            return Range(self.absolute_position(lines[line_index]), self.absolute_position(lines[line_index + 1]));
        }
    }`);
  const m=item(impl.body,"fn","bytepos_to_file_charpos");
  source.push(m.tokens.join(" "));
  const b=m.body,loop=top(b,"for"),test=b.indexOf("if"),add=b.indexOf("total_extra_bytes",test);
  check(b.slice(loop,loop+10).join("")==="formbcinself.multibyte_chars.iter()" &&
    b.slice(test,test+6).join("")==="ifmbc.pos<bpos" && b.slice(add,add+9).join("")==="total_extra_bytes+=mbc.bytesasu32-",b);
  out.push("", "    bytepos_to_file_charpos(bpos: RelativeBytePos): CharPos {",
    "        let self = this;", "        let total_extra_bytes = "+b[4]+";",
    "        for (let mbc of self.multibyte_chars) {","            if (mbc.pos < bpos) {",
    "                total_extra_bytes += (mbc.bytes as u32) - "+b[add+9]+";",
    "                assert((bpos as u32) >= (mbc.pos as u32) + (mbc.bytes as u32));","            } else {","                break;","            }","        }",
    "        assert(total_extra_bytes <= (bpos as u32));","        return CharPos((bpos as usize) - (total_extra_bytes as usize));","    }");
  source.push("}");
  out.push("}","",...normalize(t,source),"");
  const ts=out.join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {ts,report,scanReport:projection.report};
}
if(import.meta.main) {
  const {target,ts,report,scanReport}=await sourceFileFragment();
  console.log(report);
  console.log(scanReport);
  await Bun.write(target,ts);
}
