import {LlvmSelfProfiler,selfprofile_before_pass_callback as start,selfprofile_after_pass_callback as end} from "../output/rustc_codegen_llvm/src/back/profiling";
import type {EventId,Lib,StringComponent,StringId,SelfProfiler} from "../output/rustc_codegen_llvm/src/back/profiling.api";

class Interval {
    ended=false;
    constructor(readonly recorder: Recorder,readonly label:string){}
    [Symbol.dispose](){
        if(this.ended)throw Error("double drop");
        this.ended=true;
        this.recorder.events.push("-"+this.label);
    }
}

// Observe the complete event stream at the external measureme boundary.
export class Recorder implements SelfProfiler {
    readonly events:string[]=[];
    readonly labels:string[]=[];
    readonly tids:number[]=[];
    get profiler(){return this;}
    alloc_string(s:string|readonly StringComponent[]):StringId{
        let label="";
        if(typeof s==="string")label=s;
        else for(const item of s){
            if("Ref" in item){
                const index=Number(item.Ref);
                if(index<0||index>=this.labels.length)throw Error("unknown StringId");
                label+=String(this.labels[index]);
            }else label+=item.Value;
        }
        this.labels.push(label);
        return BigInt(this.labels.length-1);
    }
    get_or_alloc_cached_string(s:string):StringId{
        const i=this.labels.indexOf(s);
        return i<0?this.alloc_string(s):BigInt(i);
    }
    start_recording_interval_event(kind:StringId,id:EventId,thread:number){
        if(this.labels[Number(kind)]!=="LLVM Pass"||!thread)throw Error("invalid interval");
        this.tids.push(thread);
        const label=this.labels[Number(id.label)];
        this.events.push("+"+label);
        return new Interval(this,label);
    }
}

// Typed demangler test input. Keep its operations separate from the
// translated pass-label construction and the C pointer conversion.
class Label {
    constructor(readonly name:string){}
    to_string(){return this.name;}
}
export class Symbols implements Lib {
    readonly names:string[]=[];
    demangle(s:string){
        this.names.push(s);
        return new Label(s==="_ZN3foo3barE"?"foo::bar":s);
    }
}
const encoder=new TextEncoder();
export function bytes(s:string){return TextEncoder.prototype.encode.call(encoder,s+"\0extra");}

export function run(){
    const recorder=new Recorder(),lib=new Symbols();
    {
        using state=new LlvmSelfProfiler(recorder,lib);
        end(state);
        start(state,bytes("CGSCC"),bytes("((_ZN3foo3barE, 🦀, 名))"));
        start(state,bytes("inline"),bytes("()"));
        end(state);
        end(state);
        start(state,bytes("inline"),bytes("終"));
    }
    return recorder.events.join("|");
}
if(import.meta.main)Bun.write(Bun.stdout,run()+"\n");
