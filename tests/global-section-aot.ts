import {insert_reference_to_gdb_debug_scripts_section_global as insert,
    get_or_insert_gdb_debug_scripts_section_global as get,
    needs_gdb_debug_scripts_section as needs} from "../output/rustc_codegen_llvm/src/debuginfo/gdb"
import {DebuggerVisualizerFile as File,DebuggerVisualizerType as Kind,CrateSourceFlags as Flags,CrateType as C,DebugInfo,llvm,
    type Builder,collect_debugger_visualizers_transitive as collect} from "../output/rustc_codegen_llvm/src/debuginfo/gdb.inputs"
import {OwnedPath} from "../src/host-tool"
import {Module,BasicBlock} from "../src/llvm"

function check(v:boolean){if(!v)throw Error("global check failed")}
const opaque=OwnedPath.from(new Uint8Array([0xff,0x2f,0x41]))
const source=new Uint8Array(Buffer.from("#字🦀\n","utf8"))
const local=File.new(source,Kind.GdbPrettyPrinter,opaque)
const erased=local.path_erased()
const natvis=File.new(source,Kind.Natvis,OwnedPath.from("x"))
const additional=File.new(new Uint8Array([0x21]),Kind.GdbPrettyPrinter,OwnedPath.from("a/b"))
const duplicate=File.new(new Uint8Array([0x21]),Kind.GdbPrettyPrinter,OwnedPath.from("a/./b/"))
const first=File.new(new Uint8Array([0x01]),Kind.GdbPrettyPrinter,OwnedPath.from("first"))
const flags=[0,Flags.DYLIB,Flags.RLIB,Flags.RMETA,Flags.SDYLIB_INTERFACE]
const hits:number[]=[]
class Context implements Builder{
    tcx=this
    llmod=new Module()
    opts={debuginfo:DebugInfo.Full}
    target={emit_debug_gdb_scripts:true}
    block=new BasicBlock("@run","entry")
    types:C[]=[C.Rlib,C.ProcMacro]
    crate_name(id:number){check(id===0);return "測🦀"}
    crate_types(){return this.types}
    readonly dependencies=[1,2,3,4]
    crates(){return this.dependencies}
    debugger_visualizers(id:number){
        hits.push(id)
        if(id===0)return [local,natvis,additional]
        if(id===2)return [erased,duplicate]
        if(id===3)return [first]
        throw Error("unexpected visualizer source")
    }
    used_crate_source_flags(id:number){return new Flags(flags[id|0])}
    sess(){return this}
    type_i8(){return "i8"}
    type_byte_array(len:number){return len}
    define_global(name:string,ty:number){return this.llmod.define_global(name,ty)}
    const_bytes(bytes:Uint8Array){return bytes}
    volatile_load(ty:string,ptr:llvm.Value,align:number){
        this.block.emit("load volatile "+ty+", ptr "+ptr.operand()+", align "+align)
    }
}
const cx=new Context()
check(!needs(cx))
insert(cx)
check(cx.llmod.globals.length===0&&cx.block.body.length===0)
for(const kind of [C.Executable,C.Dylib,C.Cdylib,C.StaticLib,C.Sdylib]){
    cx.types=[C.Rlib,kind]
    check(needs(cx))
}
cx.target.emit_debug_gdb_scripts=false
check(!needs(cx))
cx.target.emit_debug_gdb_scripts=true
cx.opts.debuginfo=DebugInfo.None
check(!needs(cx))
cx.opts.debuginfo=DebugInfo.Limited
const selected=collect(cx,Kind.GdbPrettyPrinter)
check(selected.length===4&&selected[0].src===first.src&&selected[1].src===additional.src)
check(selected[2].src===source&&selected[2].path===null&&selected[2]!==erased)
check(selected[3].src===source&&selected[3].path!==opaque&&selected[3].path?.raw()[0]===255)
check(collect(cx,Kind.Natvis)[0].visualizer_type===Kind.Natvis)
hits.length=0
insert(cx)
check(hits.join(",")==="0,2,3")
hits.length=0
check(get(cx)===get(cx)&&cx.llmod.globals.length===1&&hits.length===0)
cx.block.emit("ret void",true)
cx.llmod.blocks.push(cx.block)
console.log(cx.llmod.render("@run"))
