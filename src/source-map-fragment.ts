import {resolve} from "node:path";
import {item,parts,top} from "./fragment";
import {groupEnd,rustTokens} from "./rust";
import {checkSimilarity} from "./similarity";
import {modulePath} from "./modules";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的來源檔映射語法 "+t.slice(0,35).join(" "));
}

function expr(raw:string):string {
  return raw.replaceAll("&","").replaceAll("::",".")
    .replaceAll(".cloned()","").replaceAll(".into()","")
    .replaceAll(".insert(",".set(")
    .replaceAll(", ",",").replaceAll(",",", ");
}

// Lower the fallible operations to throwing calls, keeping the call order.
function body(name:string,t:Tokens) {
  const raw=t.join("");
  if(name==="read_file") {
    const m=raw.match(/^letmutfile=File::open\((\w+)\)\?;letsize=file\.metadata\(\)\.map\(\|metadata\|metadata\.len\(\)\)\.ok\(\)\.unwrap_or\(0\);ifsize>(SourceFile::MAX_FILE_SIZE.into\(\))\{returnErr\(io::Error::other\(format!\(("[^"]+"),SourceFile::MAX_FILE_SIZE\)\)\);\}letmutcontents=String::new\(\);file.read_to_string\(&mutcontents\)\?;Ok\((\w+)\)$/);
    check(m,t);
    return ["let file = await File.open("+m[1]+");",
      "if (!(file instanceof File)) throw TypeError();",
      "let size = file.metadata().len();","if (size > "+expr(m[2])+") {",
      '    throw RangeError('+m[3].replace('{}','" + SourceFile.MAX_FILE_SIZE + "')+');',"}",
      "let contents = await file.read_to_string();","return Ok("+m[4]+");"];
  }
  if(name==="load_file") {
    const m=raw.match(/^letsrc=(self\.file_loader\.read_file\(\w+\))\?;letfilename=FileName::Real\((self\.path_mapping\.to_real_filename\(&self\.working_dir,\w+\))\);Ok\((self\.new_source_file\(\w+,\w+\))\)$/);
    check(m,t);
    return ["let src = await "+expr(m[1])+";","let filename = FileName.Real("+expr(m[2])+");","return Ok("+expr(m[3])+");"];
  }
  if(name==="source_file_by_stable_id") {
    check(raw==="self.files.borrow().stable_id_to_source_file.get(&stable_id).cloned()",t);
    return ["return "+expr(raw)+";"];
  }
  if(name==="register_source_file") {
    const statements=parts(t,";");
    check(statements.length===6,t);
    const [borrow,start,arc,push,insert,result]=statements.map(p=>p.join(""));
    const m=start.match(/^file.start_pos=BytePos\(ifletSome\((\w+)\)=(files.source_files).last\(\)\{(\w+.end_position\(\)).0.checked_add\((\d+)\).ok_or\(OffsetOverflowError\)\?\}else\{(\d+)\}\)$/);
    check(m && borrow==="letmutfiles=self.files.borrow_mut()" && arc==="letfile=Arc::new(file)" &&
      push==="files.source_files.push(Arc::clone(&file))" &&
      insert==="files.stable_id_to_source_file.insert(file_id,Arc::clone(&file))" && result==="Ok(file)",t);
    return ["let files = "+expr(borrow.split("=")[1])+";",
      "let "+m[1]+" = "+m[2]+".last();",
      "file.start_pos = BytePos.from_u32("+m[1]+" ? checked_add("+m[3]+", "+m[4]+").ok_or(OffsetOverflowError) : "+m[5]+");",
      expr(push)+";",expr(insert)+";","return Ok(file);"];
  }
  if(name==="new_source_file") {
    const m=raw.match(/^(self.try_new_source_file\(\w+,\w+\)).unwrap_or_else\(\|OffsetOverflowError\|\{eprintln!.*FatalError.raise\(\)\}\)$/);
    check(m,t);
    const msg=t[t.indexOf("eprintln")+3];
    check(msg.includes("{}"),t);
    return ["try {","    return "+expr(m[1])+";","} catch (error) {","    if (error instanceof RangeError) {",
      '        throw RangeError('+msg.replace('{}','" + SourceFile.MAX_FILE_SIZE + "')+');',"    }","    throw error;","}"];
  }
  if(name==="lookup_source_file_idx") {
    const m=raw.match(/^self.files.borrow\(\).source_files.partition_point\(\|(\w+)\|(\w+).start_pos<=(\w+)\)-(\d+)$/);
    check(m && m[1]===m[2],t);
    return ["return self.files.borrow().source_files.partition_point("+m[1]+" => "+m[2]+".start_pos <= "+m[3]+") - "+m[4]+";"];
  }
  if(name==="lookup_source_file" || name==="lookup_byte_offset") {
    const statements=parts(t,";");
    check(statements.length===(name==="lookup_source_file"?2:4),t);
    const [idx,lookup,offset,result]=statements.map(p=>p.join(""));
    check(idx.startsWith("letidx=self.lookup_source_file_idx(") &&
      lookup.replace(/^letsf=/,"")==="Arc::clone(&(*self.files.borrow().source_files)[idx])",t);
    const code=["let idx = "+expr(idx.slice(7))+";"];
    const get="Arc.clone(self.files.borrow().source_files.at(idx))";
    if(name==="lookup_source_file")return [...code,"return "+get+";"];
    check(offset==="letoffset=bpos-sf.start_pos" && result==="SourceFileAndBytePos{sf,pos:offset}",t);
    return [...code,"let sf = "+get+";","let offset = bpos - sf.start_pos;","return {sf, pos: offset};"];
  }
  const m=raw.match(/^letstable_id=(StableSourceFileId::from_filename_in_current_crate\(&\w+\));match(self.source_file_by_stable_id\(\w+\))\{Some\((\w+)\)=>Ok\(\3\),None=>\{letsource_file=(SourceFile::new\(\w+,\w+),self.hash_kind,self.checksum_hash_kind\)\?;debug_assert_eq!\((\w+.stable_id),(\w+)\);(self.register_source_file\(\w+,\w+\))\}\}$/);
  check(name==="try_new_source_file" && m,t);
  return ["let stable_id = "+expr(m[1])+";","let "+m[3]+" = "+expr(m[2])+";",
    "if ("+m[3]+" !== undefined) return Ok("+m[3]+");",
    "let source_file = "+expr(m[4])+");","debug_assert_eq("+m[5]+", "+m[6]+");","return "+expr(m[7])+";"];
}

function method(impl:Tokens,name:string,source:string[]) {
  const m=item(impl,"fn",name),h=m.head,start=top(h,"("),end=groupEnd(h,start);
  source.push(m.tokens.join(" "));
  const args=parts(h.slice(start+1,end-1));
  check(args.shift()?.join("")==="&self",h);
  const params=args.map(p=>p.join("").replace(/^mut/,"").replace(":&Path",": string").replace(":String",": string"));
  const ret=h.slice(end+1).join("").replace("io::Result<String>","Promise<string>")
    .replace("io::Result<","Promise<").replace(",OffsetOverflowError",", OffsetOverflowError");
  const self=name==="read_file"?[]:["        let self = this;"];
  return ["    "+(h[0]==="pub"?"public ":"")+(ret.startsWith("Promise")?"async ":"")+name+"("+params.join(", ")+"): "+ret+" {",
    ...self,...body(name,m.body).map(l=>"        "+l),"    }"];
}

export async function sourceMapFragment(input?:string) {
  const path="rustc_span/src/source_map",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text()),def=item(t,"struct","SourceMap"),files=item(t,"struct","SourceMapFiles");
  const loader=item(t,"impl","FileLoader"),impl=item(t,"impl","SourceMap");
  check(loader.head.join("")==="implFileLoaderforRealFileLoader",loader.head);
  const source=[loader.head.join(" ")+" {"];
  const out=['import {RealFileName, checked_add, usize, SourceFileAndBytePos, Result, OffsetOverflowError, Ok, RwLock, ReadGuard, MappedReadGuard, Arc, Option, MonotonicVec, UnhashMap, File, FileName, BytePos, StableSourceFileId, debug_assert_eq, FilePathMapping} from "'+modulePath(target,resolve(import.meta.dir,"source"))+'";',
    'import {SourceFile} from "./lib.partial";',"","export class RealFileLoader {",
    ...method(loader.body,"read_file",source),"}","","class SourceMapFiles {"];
  source.push("}",files.tokens.join(" "));
  const collections=files.body.join("").split(">,").filter(Boolean);
  check(collections.length===2,files.body);
  for(const field of collections) {
    const key=field.slice(0,field.indexOf(":"));
    const init=field.slice(key.length+1)+">";
    check(key && (init==="monotonic::MonotonicVec<Arc<SourceFile>>" || init==="UnhashMap<StableSourceFileId,Arc<SourceFile>>"),files.body);
    out.push("    "+key+" = new "+init.replace("monotonic::","").replace(",",", ")+"();");
  }
  const fields=parts(def.body).filter(p=>["files","file_loader","path_mapping","working_dir"].includes(p[0]));
  check(fields.map(p=>p.join("")).join(",")==="files:RwLock<SourceMapFiles>,file_loader:IntoDynSyncSend<Box<dynFileLoader+Sync+Send>>,path_mapping:FilePathMapping,working_dir:RealFileName",def.body);
  source.push(def.head.join(" ")+" { "+fields.map(p=>p.join(" ")).join(",")+" }",impl.head.join(" ")+" {");
  out.push("}","","export class SourceMap {","    private files_ = new RwLock(new SourceMapFiles());",
    "    private file_loader = new RealFileLoader();","    private path_mapping = new FilePathMapping();",
    "    private working_dir: RealFileName = process.cwd();");
  for(const name of ["load_file","source_file_by_stable_id","register_source_file","new_source_file","try_new_source_file","lookup_source_file","lookup_byte_offset","lookup_source_file_idx"]) {
    out.push("",...method(impl.body,name,source).map(line=>line.replaceAll("self.files.","self.files_.")));
  }
  // Field and method names occupy different namespaces in Rust.
  {
    const getter=item(impl.body,"fn","files");
    check(getter.tokens.join("")==="pubfnfiles(&self)->MappedReadGuard<'_,monotonic::MonotonicVec<Arc<SourceFile>>>{ReadGuard::map(self.files.borrow(),|files|&files.source_files)}",getter.tokens);
    source.push(getter.tokens.join(" "));
    out.push("","    public files(): MappedReadGuard<MonotonicVec<Arc<SourceFile>>> {",
      "        return ReadGuard.map(this.files_.borrow(), files => files.source_files);","    }");
  }
  source.push("}");
  out.push("}","");
  const ts=out.join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,ts,report};
}
if(import.meta.main) {
  const {target,ts,report}=await sourceMapFragment();
  console.log(report);
  await Bun.write(target,ts);
}
