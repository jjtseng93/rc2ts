import {Builder,CodegenCx} from "../output/rustc_codegen_gcc/src/debuginfo";
import {FileName,Location,type Lookup} from "../output/rustc_codegen_gcc/src/debuginfo.api";
import {SourceFile} from "../output/rustc_span/src/lib.partial";

class DebugName extends FileName.Real{
    constructor(readonly pathName:string){super();}
    path(scope:number){
        if(scope!==8)throw Error("wrong remap scope");
        return this;
    }
    to_string_lossy(){return this.pathName;}
}

class InputFile{
    readonly source=SourceFile.new("input.rs","a\n🦀字 x\n");
    constructor(readonly name:DebugName|FileName.Other){this.source.start_pos=500;}
    lines(){return this.source.line_starts();}
    relative_position(pos:number){return this.source.relative_position(pos);}
}
export class Inputs{
    enabled=false;
    readonly target={is_like_msvc:false};
    readonly context=new CodegenCx<string,void>(this,()=>this);
    readonly builder=new Builder(this.context,null);
    constructor(readonly file=new InputFile(new DebugName("重對應🦀.rs"))){}
    source_map(){return this;}
    lookup_line(pos:number):Lookup{
        const sf=this.file,line=sf.source.lookup_line(sf.relative_position(pos));
        return line===null?{ok:false,error:sf}:{ok:true,value:{sf,line}};
    }
    new_location(filename:string,line:number,col:number){return new Location(filename+":"+line+":"+col);}
    set_debug_info(value:boolean){this.enabled=value;}
}
class Address{
    current:Location<string>|null=null;
    set_location(location:Location<string>){this.current=location;}
}
class Span{
    constructor(readonly pos:number){}
    lo(){return this.pos;}
}
export function run(){
    const inputs=new Inputs(),b=inputs.builder,span=new Span(510);
    inputs.context.debuginfo_finalize();
    const loc=b.dbg_loc(undefined,null,span);
    const addr=new Address();
    b.dbg_var_addr(undefined,loc,addr,0n,[],null);
    if(addr.current!==loc||!inputs.enabled)throw Error("address location");
    b.set_dbg_loc(loc);
    if(b.location!==loc||b.dbg_location_clone_with_discriminator(loc,17)!==loc)throw Error("location");
    b.clear_dbg_loc();
    if(b.location!==null)throw Error("reset");
    inputs.target.is_like_msvc=true;
    const msvc=b.dbg_loc(undefined,loc,span);
    const other=new Inputs(new InputFile(new FileName.Other("<macro>"))).builder;
    const anon=other.dbg_loc(undefined,msvc,span);
    other.set_dbg_loc(anon);
    if(other.location!==anon||anon.ptr!==null)throw Error("Some(null handle)");
    return loc.ptr+"/"+msvc.ptr;
}
if(import.meta.main)console.log(run());
