import {SessionGlobals,SESSION_GLOBALS} from "../src/text-symbol";
import {FileCache,LocationSet,Path,Text,type ExpnData,MaybeRelSourceLoc} from "../src/host-debug-lines";
import type {Address} from "../src/host-gimli";
import {ExpnId,HygieneData,session} from "../output/rustc_span/src/hygiene.locations";
import {FileName,SourceFileHashAlgorithm,FuncId,LineString,FileInfo,type SourceFile,type DebugContext,type LineProgram,type SourceFileAndLine,type MachSrcLoc,type TyCtxt} from "../output/rustc_codegen_cranelift/src/debuginfo/line_info.api";
import {get_span_loc,add_dbg_loc,create_debug_lines} from "../output/rustc_codegen_cranelift/src/debuginfo/line_info";

export class Pos{
    constructor(readonly context:number,readonly start:number){}
    lo(){return this.start;}
    ctxt(){return this.context;}
}
export class Foreign{
    readonly ids=new Map<bigint,ExpnData>();
    get(id:ExpnId){
        const d=this.ids.get(BigInt(id.krate)<<32n|BigInt(id.local_id));
        if(!d)throw Error("missing foreign expansion");
        return d;
    }
}
export function locations(){
    const foreign=new Foreign();
    foreign.ids.set(0x1_0000_0003n,{call_site:new Pos(2,108),collapse_debuginfo:true});
    return new HygieneData({
        syntax_context_data:[0,1,2,3].map(n=>({outer_expn:new ExpnId(n===3?1:0,n)})),
        local_expn_data:new Map([[1,{call_site:new Pos(0,101),collapse_debuginfo:true}],
            [2,{call_site:new Pos(1,104),collapse_debuginfo:false}]]),
        foreign_expn_data:foreign,
    });
}
class Hash{
    readonly value=new Uint8Array(32);
    kind=SourceFileHashAlgorithm.Md5;
    hash_bytes(){return new Uint8Array(this.value.buffer,0,16);}
}
export class Input implements SourceFile{
    name:SourceFile["name"]={kind:FileName.Real,path:this};
    filename=new Uint8Array(Buffer.from("./src/🙂.rs"));
    stable_id=4n;
    src_hash=new Hash();
    src:Text|null=new Text("😊a\n🙂b");
    remote:Text|null=null;
    external_src=this;
    read(){return this;}
    get_source(){return this.remote;}
    path(scope:number){
        if(scope!==8)throw Error("unexpected scope");
        return new Path(this.filename);
    }
    lines(){return [0,6];}
    relative_position(n:number){return n-100;}
}
export class Tcx implements TyCtxt{
    sess=this;
    input=new Input();
    missing=false;
    ensure=0;
    source_map(){return this;}
    lookup_line(pos:number):{Err:SourceFile}|{Ok:SourceFileAndLine}{
        return this.missing?{Err:this.input}:{Ok:{sf:this.input,line:pos>=106?1:0}};
    }
    ensure_source_file_source_present(file:SourceFile){
        this.ensure++;
        return file.external_src.read().get_source()!==null;
    }
}
type Row={file:number;line:bigint;column:bigint;address_offset:bigint};
export class Lines implements LineProgram{
    strings:Uint8Array[]=[];
    directories:LineString[]=[];
    files:{name:LineString;dir:number;info:FileInfo|null}[]=[];
    file_has_md5=true;
    version=5;
    rows:Row[]=[];
    addr:Address|null=null;
    end=0n;
    current:Row={file:0,line:0n,column:0n,address_offset:0n};
    encoding(){return this;}
    add(value:Uint8Array){return this.strings.push(value)-1;}
    add_directory(name:LineString){return this.directories.push(name);}
    default_directory(){return 0;}
    add_file(name:LineString,dir:number,info:FileInfo|null){return this.files.push({name,dir,info})-1;}
    row(){return this.current;}
    generate_row(){this.rows.push({...this.current});}
    begin_sequence(addr:Address|null){this.addr=addr;}
    end_sequence(offset:bigint){this.end=offset;}
}
export class State implements DebugContext{
    lines=new Lines();
    dwarf={unit:{line_program:this.lines},line_strings:this.lines};
    created_files=new FileCache();
    embed_source=true;
    function_source_loc:[number,bigint,bigint]=[41,29n,23n];
    source_loc_set=new LocationSet();
}
export class Code{
    buffer=this;
    size=48;
    rows:MachSrcLoc[]=[];
    compiled_code(){return this;}
    unwrap(){return this;}
    get_srclocs_sorted(){return this.rows;}
    total_size(){return this.size;}
}
export function lines(){
    const globals=SessionGlobals.new(0,[],null);
    session.bind(globals,locations());
    using scope=SESSION_GLOBALS.enter(globals);
    let state=new State(),tcx=new Tcx(),code=new Code();
    let [file,line,col]=get_span_loc(state,tcx,new Pos(1,100),new Pos(3,111));
    let loc=add_dbg_loc(state,file,line,col);
    code.rows=[{start:1,end:2,loc:new MaybeRelSourceLoc(loc.bits())},{start:5,end:31,loc:new MaybeRelSourceLoc(0x7fff_ffff)}];
    let size=create_debug_lines(state,state,FuncId.from_u32(7),code);
    return size+" "+state.lines.end+" "+state.lines.rows[0].line+" "+state.lines.rows[0].column+" "+
        state.lines.rows[1].file+" "+Buffer.from(state.lines.strings[1]).toString();
}
if(import.meta.main)console.log(lines());
