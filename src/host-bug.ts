// The spanless rustc_span::bug! entry point passes lazy format arguments
// and the original Rust call site to its diagnostic hook. A handled
// diagnostic unwinds with a marker instead of formatting the message again.
import {Debug} from "./std-debug-values";
import {formatLayout} from "./std-format-str";
export class ExplicitBug{}
export type BugLocation={readonly file:string;readonly line:number;readonly column:number};
type Emit=(span:null,args:()=>string,location:BugLocation)=>boolean;
export class BugHandler{
  constructor(private readonly emit:Emit|null=null){}
  call(span:null,args:()=>string,location:BugLocation){
    return this.emit!==null&&this.emit(span,args,location);
  }
}
// Callback pointers cannot be shared across Bun worker isolates.
function mainThread(){
  if(!Bun.isMainThread)throw Error("function pointers cannot be shared between workers");
}
class Diagnostic{
  private current=new BugHandler();
  swap(next:BugHandler){
    mainThread();
    const previous=this.current;
    this.current=next;
    return previous;
  }
  report(args:()=>string,location:BugLocation){
    mainThread();
    return this.current.call(null,args,location);
  }
}
export const EMIT_BUG_DIAGNOSTIC=new Diagnostic();
export function bug(pattern:string,values:readonly Debug[],file:string,line:number,column:number):never{
  const args=()=>{
    const {fields,slots,specs}=formatLayout(pattern);
    let text=fields[0];
    for(let i=0;i<slots.length;i++){
      const value=values.at(slots[i])!;
      text+=(specs[i]==="?"?Debug.value(value):String(value))+fields[i+1];
    }
    return text;
  };
  if(EMIT_BUG_DIAGNOSTIC.report(args,{file,line,column}))throw new ExplicitBug();
  throw Error(args());
}
