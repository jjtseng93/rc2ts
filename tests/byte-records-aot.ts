import {make_coords} from "../output/rustc_codegen_llvm/src/coverageinfo/mapgen/spans";
import {SourceFile,SourceMap,LocalFileId} from "../output/rustc_codegen_llvm/src/coverageinfo/mapgen/spans.imports";
import {SourceFile as RustSource} from "../output/rustc_span/src/lib.partial";

export class RangeSpan {
  constructor(readonly start:number,readonly end:number){}
  lo(){return this.start;}
  hi(){return this.end;}
  is_empty(){return this.start===this.end;}
}

if(import.meta.main){
  const raw=RustSource.new("測試🦀.rs","\ufeffé🦀\r\n中🦋!");
  raw.start_pos=32;
  const file=new SourceFile(raw,10),source_map=new SourceMap();
  const coords=make_coords(source_map,file,new RangeSpan(34,46));
  if(!coords)throw Error("missing coordinates");
  const c=coords.make_coverage_span(new LocalFileId(0));
  const zero=make_coords(source_map,new SourceFile(raw,-1),new RangeSpan(39,42));
  if(!zero)throw Error("missing offset");
  console.log([c.file_id,c.start_line,c.start_col,c.end_line,c.end_col,zero.start_line,zero.start_col,zero.end_col].join(","));
}
