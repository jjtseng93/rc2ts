import {SpannedEventArgRecorder} from "../output/rustc_span/src/profiling";
import type {Arg,EventArgRecorder,SourceMap,crate} from "../output/rustc_span/src/profiling.imports";
import {SourceMap as Files} from "../output/rustc_span/src/source_map.partial";

// Supply both borrowed compiler inputs. The wrapper must reuse their state.
class Interner implements EventArgRecorder{
  readonly args:number[]=[];
  readonly ids=new Map<string,number>();
  record_arg<A extends Arg>(arg:A){
    const borrowed=typeof arg==="string"?arg:arg.borrow();
    let id=this.ids.get(borrowed);
    if(id===undefined){
      const owned=typeof arg==="string"?arg:arg.into();
      id=this.ids.size;
      this.ids.set(owned,id);
      console.log(id,owned);
    }
    this.args.push(id);
  }
}
class Owned{
  allocations=0;
  constructor(private label:string){}
  borrow(){return this.label;}
  into(){this.allocations++;return this.label;}
}
class Source implements SourceMap{
  readonly files=new Files();
  readonly file=this.files.new_source_file("原.rs","中🙂\r\n介面\n");
  private location(pos:number){
    const rel=this.file.relative_position(pos),i=this.file.lookup_line(rel);
    if(i===null)throw Error("missing line");
    const start=this.file.relative_position(this.file.line_bounds(i).start);
    const col=this.file.bytepos_to_file_charpos(rel)-this.file.bytepos_to_file_charpos(start);
    return (i+1)+":"+(col+1);
  }
  span_to_string(span:crate.Span,scope:number){
    if(!this.file.contains(span.hi))throw RangeError("outside source");
    const name=(scope&8)!==0?"編譯.rs":this.file.name;
    return name+":"+this.location(span.lo)+": "+this.location(span.hi);
  }
}
const interner=new Interner(),src=new Source(),arg=new Owned("🦀");
const recorder=new SpannedEventArgRecorder(interner);
recorder.record_arg_with_span(src,arg,{lo:3,hi:7});
recorder.record_arg_with_span(src,arg,{lo:3,hi:7});
recorder.record_arg_with_span(src,"跨行",{lo:0,hi:11});
try{recorder.record_arg_with_span(src,"無效",{lo:3,hi:999});}catch(e){console.log(String(e));}
console.log(arg.allocations,interner.args.join(","));
