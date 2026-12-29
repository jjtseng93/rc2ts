import {bind,inside,print,read} from "./choice-head";
import {visitorSource} from "./visitor-source";
import {functionHeader,type Row} from "./item-syntax";
import {members,decl} from "./receiver-types";
import {same} from "./query-contract";
import {memberName} from "./record-fields";
import type {RecordIndex,RecordScope,Declaration} from "./record-index";
import {need} from "./traversal-model";
import {debugInputs} from "./backend-debug-inputs";

type Notes=(n:number,...keys:string[])=>string;
const debugTypes=new Map(Object.entries({
    "Instance<'tcx>":"Instance<tcx>","&FnAbi<'tcx,Ty<'tcx>>":"FnAbi<tcx,Ty<tcx>>",
    "Option<Function<'gcc>>":"Option<Function<gcc>>","BytePos":"BytePos","Span":"Span",
    "Self::DIScope":"DIScope","Self::DIVariable":"DIVariable","Self::DILocation":"DILocation<gcc>",
    "Option<Self::DILocation>":"Option<DILocation<gcc>>","&SourceFile":"SourceFile","Symbol":"Symbol",
    "Ty<'tcx>":"Ty<tcx>","VariableKind":"VariableKind","Self::Value":"RValue<gcc>","Size":"Size",
    "&[Size]":"readonly Size[]","&Option<Range<Size>>":"Option<Range<Size>>","u32":"u32",
    "&str":"string","Option<ExistentialTraitRef<'tcx>>":"Option<ExistentialTraitRef<tcx>>",
}));

// Resolve backend associated types before comparing each impl with the
// matching trait. Names of individual parameters belong to the impl.
function head(d:Declaration){
    const h=functionHeader(d.row,d.start);
    need(h&&!h.generics.length&&!h.predicates.length&&h.params.length,"debug trait method");
    const convert=(t:Row)=>{
        const raw=t.join("").replace("Self::Function","Function<'gcc>").replace("RValue<'gcc>","Self::Value");
        const ty=debugTypes.get(raw);need(ty,"debug type "+raw);return ty;
    };
    const args=h.params.slice(1).map(p=>{
        const a=read(p,"@key:@@@type");return [memberName(a.key[0]),convert(a.type)];
    });
    const result=h.result.length?convert(h.result):"void";
    const sig=memberName(h.name)+"("+args.map(([k,v])=>k+": "+v).join(", ")+")";
    return {name:h.name,body:d.row.slice(h.body),types:args.map(x=>x[1]),result,parameters:h.params.slice(1).map(p=>p[0]),
        shape:[h.params[0].join(" "),...args.map(x=>x[1]),result].join(";"),signature:sig+(h.result.length?": "+result:"")};
}

function lower(t:Row,h:ReturnType<typeof head>,lookup:string){
    const {parameters:ps,types,result}=h;
    if(!t.length){
        need(["void","DIScope","DIVariable"].includes(result),"empty non-unit method");
        return "";
    }
    const env=Object.fromEntries(ps.map((p,i)=>["p"+i,[p]]));
    if(result==="Option<"+types[0]+">"&&bind(t,"Some(@p0)",env))return "return Some("+memberName(ps[0])+");";
    if(types[0]==="DILocation<gcc>"&&result==="void"&&bind(t,"self.location=Some(@p0);",env))return "this.location = Some("+memberName(ps[0])+");";
    if(result==="void"&&bind(t,"self.location=None;"))return "this.location = None;";
    if(types[2]==="RValue<gcc>"&&types[1]==="DILocation<gcc>"&&result==="void"&&
        bind(t,'#[cfg(feature="master")] @p2.set_location(@p1);',env))return print(env,"@p2.set_location(@p1);");
    need(types[2]==="Span"&&result==="DILocation<gcc>","location input");
    const a=read(t,`
        let @pos = @p2.lo();
        let DebugLoc { file,line,col } = self.@lookup(@pos);
        match file.name {
            rustc_span::FileName::Real(ref @name) => self.context.new_location(
                @name.path(rustc_span::RemapPathScopeComponents::DEBUGINFO).to_string_lossy(),
                line as i32, col as i32,
            ),
            _ => Location::null(),
        }`,{...env,lookup:[lookup]});
    return print(a,`let @pos = @p2.lo();
        let {file,line,col} = this.cx.@lookup(@pos);
        let @name = file.name;
        return @name instanceof FileName.Real ? this.cx.context.new_location(
            @name.path(RemapPathScopeComponents.DEBUGINFO).to_string_lossy(),
            line|0, col|0,
        ) : Location.null();`);
}

function implementation(s:RecordScope,trait:string,t:Row,notes:Notes,lookup:string){
    const b=s.find([trait]);need(b&&b.kind==="trait","debug trait "+trait);
    const {row,start}=decl(b);
    const expected=new Map<string,ReturnType<typeof head>>();
    for(const m of members(row,row.indexOf("{",start))){
        if(m.row.at(-1)!==";")continue; // Unused methods with their own default body.
        const f=head(m);expected.set(f.name,f);
    }
    let api="export interface "+trait+"<gcc,tcx>{\n",impl="";
    for(const m of members(t,0)){
        need(!m.vis&&!m.attrs.length&&m.start===0,"unhandled impl metadata");
        const h=head(m),e=expected.get(h.name);
        need(e&&e.shape===h.shape,"wrong trait method "+h.name);
        expected.delete(h.name);
        api+="    "+e.signature+(e.signature.endsWith(")")?": void":"")+";\n";
        impl+=notes(4,"fn",h.name)+"    "+h.signature+" {";
        const body=inside(h.body);
        const code=lower(body,h,lookup);
        const n=notes(8,"}");
        impl+=(code||n?"\n"+n+(code?"        "+code+"\n":"")+"    ":"")+"}\n";
    }
    need(!expected.size,"missing trait implementation");
    return {api:api+"}\n",impl};
}

export function backendDebugInfo(tokens:Row,get:()=>RecordIndex,master:boolean,host:string){
    if(!master||!["DebugInfoCodegenMethods","DebugInfoBuilderMethods","SourceFileAndLine","Location","Builder"].every(x=>tokens.includes(x)))return;
    const {a,d,emit,notes}=visitorSource(tokens,row=>({a:read(row,`
        pub(super) const @UNKNOWN_LINE_NUMBER:u32=0;
        pub(super) const @UNKNOWN_COLUMN_NUMBER:u32=0;
        impl<'a,'gcc,'tcx> DebugInfoBuilderMethods<'tcx> for Builder<'a,'gcc,'tcx> @@builder
        pub struct DebugLoc {pub file:Arc<SourceFile>,pub line:u32,pub col:u32,}
        impl<'gcc,'tcx> CodegenCx<'gcc,'tcx>{
            pub fn @lookup_debug_loc(&self,@pos: BytePos)->DebugLoc {
                let (file,line,col)=match self.sess().source_map().lookup_line(@pos){
                    Ok(SourceFileAndLine{sf:file,line})=>{
                        let @line_pos=file.lines()[line];
                        let line=(line+1) as u32;
                        let col=(file.relative_position(@pos)-@line_pos).to_u32()+1;
                        (file,line,col)
                    }
                    Err(file)=>(file,@UNKNOWN_LINE_NUMBER,@UNKNOWN_COLUMN_NUMBER),
                };
                if self.sess().target.is_like_msvc {DebugLoc{file,line,col:@UNKNOWN_COLUMN_NUMBER}}
                else {DebugLoc{file,line,col}}
            }
            pub(crate) fn @finalize(&self){self.context.set_debug_info(true)}
        }
        impl<'gcc,'tcx> DebugInfoCodegenMethods<'tcx> for CodegenCx<'gcc,'tcx> @@cx
    `)}));
    const ctx=get(),s=ctx.scope;
    const paths=new Set([
        "std::ops::Range","std::sync::Arc","rustc_abi::Size","rustc_codegen_ssa::mir::debuginfo::VariableKind",
        ...["Function","Location","RValue"].map(x=>"gccjit::"+x),
        ...["DebugInfoBuilderMethods","DebugInfoCodegenMethods"].map(x=>"rustc_codegen_ssa::traits::"+x),
        ...["ExistentialTraitRef","Instance","Ty"].map(x=>"rustc_middle::ty::"+x),
        ...["BytePos","Pos","SourceFile","SourceFileAndLine","Span","Symbol"].map(x=>"rustc_span::"+x),
        "rustc_target::callconv::FnAbi","crate::builder::Builder","crate::context::CodegenCx",
    ]);
    for(const u of d.uses){
        const b=s.find(u.path);
        need(!u.vis&&!u.glob&&u.local===u.path.at(-1)&&paths.delete(u.path.join("::"))&&b,"debug import "+u.local);
        same(s,u.local,b);
    }
    need(!paths.size&&["None","Some","Ok","Err","Option"].every(x=>s.prelude(x)),"debug inputs");
    const api=ctx.relative(s,"api"),prefix=notes(0,"const");
    const builder=implementation(s,"DebugInfoBuilderMethods",a.builder,notes,a.lookup_debug_loc[0]);
    const methods=emit`
${notes(0,"struct","DebugLoc")}export interface DebugLoc {
${notes(4,"pub","file")}    file: Arc<SourceFile>,
${notes(4,"pub","line")}    line: u32,
${notes(4,"pub","col")}    col: u32,
}

export class CodegenCx<gcc,tcx> extends CodegenInputs<gcc> implements DebugInfoCodegenMethods<gcc,tcx> {
${notes(4,"fn","lookup_debug_loc")}    @lookup_debug_loc(@pos: BytePos): DebugLoc {
        let found = this.sess().source_map().lookup_line(@pos);
        let file:SourceFile, line:u32, col:u32;
        if(found.ok){
            ({sf:file,line}=found.value);
            let @line_pos = file.lines()[line];
${notes(12,"let","line","=")}            line = (line + 1) >>> 0;
            col = (file.relative_position(@pos) - @line_pos + 1) >>> 0;
        } else {
            file=found.error;
            line=@UNKNOWN_LINE_NUMBER;
            col=@UNKNOWN_COLUMN_NUMBER;
        }
${notes(8,"if","self")}        if(this.sess().target.is_like_msvc){
            return {file,line,col:@UNKNOWN_COLUMN_NUMBER};
        } else {
            return {file,line,col};
        }
    }

    @finalize() {
        this.context.set_debug_info(true);
    }
`;
    const codegen=implementation(s,"DebugInfoCodegenMethods",a.cx,notes,a.lookup_debug_loc[0]);
    ctx.provide(s,"api",debugInputs(s,host,ctx.relative(s))+builder.api+codegen.api);
    return emit`import type {Arc,BytePos} from "${"@rc2ts/host"}";
import {type u32,type Option,Some,None} from "${host}";
import {Location,FileName,RemapPathScopeComponents,BuilderInputs,CodegenInputs} from "${api}";
import type {Range,Function,RValue,Size,VariableKind,ExistentialTraitRef,Instance,Ty,SourceFile,Span,Symbol,FnAbi,DIVariable,DIScope,DILocation,DebugInfoBuilderMethods,DebugInfoCodegenMethods} from "${api}";

${prefix}export const @UNKNOWN_LINE_NUMBER: u32 = 0;
export const @UNKNOWN_COLUMN_NUMBER: u32 = 0;

export class Builder<gcc,tcx> extends BuilderInputs<gcc,tcx> implements DebugInfoBuilderMethods<gcc,tcx> {
${builder.impl}}
${methods}${codegen.impl}}
`+notes(0);
}
