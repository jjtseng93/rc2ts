import {basename} from "node:path";
import {backendTarget} from "./backend-target";
import {groupEnd} from "./rust";
import {visitorSource} from "./visitor-source";
import {scalarFunction,type ScalarSymbols} from "./clif-kernel";
import {castBindings} from "./clif-cast-api";
import {signature} from "./lint-handler";
import {need} from "./traversal-model";
import {definition} from "./expansion-bridge";
import {find,same} from "./query-contract";
import {decl} from "./receiver-types";
import {top} from "./fragment";
import {checkSimilarity} from "./similarity";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";

// Infer method dependencies from the actual prelude bindings, including
// the recursive path between integer conversions and software floating
// point. Refer to both generated modules without evaluating either at
// initialization time.
export function clifConversions(tokens:Row,get:()=>RecordIndex){
    if(!["FunctionCx","Signedness","lib_call","AbiParam","value_type"].every(t=>tokens.includes(t)))return;
    const {d,items}=visitorSource(tokens,items=>({a:{},items}));
    const ctx=get(),s=ctx.scope;
    const imports=d.uses,prelude=imports.at(-1);
    need(prelude?.glob&&prelude.path.join("::")==="crate::prelude"&&imports.every(u=>
        !u.vis&&!u.extern&&(u.glob||u.local===u.path.at(-1))),"expected unaltered backend imports");
    const qualified=imports[0].path,software=qualified.join("::")==="rustc_target::spec::Arch";
    need(software?imports.length===3&&imports[1].path.join("::")==="crate::compiler_builtins::CMP_RESULT_TY":
        imports.length===2&&qualified.length===2&&qualified[0]==="crate","conversion dependencies");
    const cx=definition(s,"FunctionCx","struct","rustc_codegen_cranelift::common");
    signature(cx,"pub(crate) tcx:TyCtxt<'tcx>,");
    signature(cx,"pub(crate) bcx:FunctionBuilder<'clif>,");
    const builder=cx.find(["FunctionBuilder"]);
    need(builder?.owner.registry==="cranelift-frontend-0.138.0","instruction builder");
    const zero=find(s,"type_zero_value"),param=find(s,"lib_call_arg_param");
    need(zero.owner===cx&&param.kind==="fn","scalar helpers");
    signature(param.owner,`pub(crate) fn lib_call(&mut self,name:&str,params:Vec<AbiParam>,mut returns:Vec<AbiParam>,
        args:&[Value],)->Cow<'_,[Value]>`);
    definition(param.owner,"Arch","enum","rustc_target::spec");
    if(software)definition(s,"Arch","enum","rustc_target::spec");
    const constant=find(s,"crate::compiler_builtins::CMP_RESULT_TY");
    const tags=constant.owner.source().tokens.join("").match(/pub\(crate\)constCMP_RESULT_TY:Type=types::I(32|64);/g);
    need(constant.kind==="const"&&tags?.length===1,"comparison type");
    need(s.find(["Type"])?.owner===constant.owner.find(["Type"])?.owner,"shared scalar types");
    if(software)same(s,"CMP_RESULT_TY",constant);
    const main=find(s,"clif_int_or_float_cast"),other=find(s,software?"codegen_cast":qualified[1]+"::codegen_cast");
    need((software?other:main).owner===s&&other.kind==="fn"&&main.kind==="fn","recursive conversion");
    same(other.owner,"clif_int_or_float_cast",main);
    const scope:ScalarSymbols={names:new Set(["type_zero_value"]),opcodes:new Set(),used:new Set()};
    if(software)for(const n of ["clif_int_or_float_cast","CMP_RESULT_TY","lib_call_arg_param"])scope.names.add(n);
    else scope.names.add(qualified[1]+"::codegen_cast");
    const docs=tokens.filter(t=>t.startsWith("//")).map(t=>t.replace(/[\r\u2028\u2029]/g," "));
    const functions:Row[]=[];
    for(let i=0;i<items.length;){
        const end=groupEnd(items,top(items,"{",i)),row=items.slice(i,end);
        const id=row[row.indexOf("fn")+1];
        need(!scope.names.has(id)&&!["match","unreachable","unimplemented","types"].includes(id),"invalid conversion declaration");
        functions.push(row);
        scope.names.add(id);
        i=end;
    }
    let body=functions.map(f=>scalarFunction(f,scope)).join("\n");
    const root=basename(main.owner.file,".rs")+".api";
    const helper=(row:Row,uses:string,imports:string,spec:string,dep:typeof zero,key:string)=>{
        const ts='import {'+imports+'} from "'+spec+'";\n'+scalarFunction(row,{...scope,names:new Set()});
        checkSimilarity(dep.owner.id,uses+row.join(" "),ts);
        ctx.provide(dep.owner,key,ts);
        return ctx.relative(dep.owner,key);
    };
    const wildcard="use crate::prelude::*;";
    const z=helper(decl(zero).row,wildcard,"FunctionBuilder,Type,Value,types","./"+root,zero,"zero");
    const extras:string[]=[];
    if(software){
        const p=helper(decl(param).row,"use rustc_target::spec::Arch;"+wildcard,
            "Arch,TyCtxt,Type,Signedness,AbiParam,types,unimplemented,match,anyOf,_,u64","../"+root,param,"param");
        extras.push('import {CMP_RESULT_TY} from "'+ctx.link(constant.owner)+'";',
            'import {clif_int_or_float_cast} from "'+ctx.link(main.owner)+'";',
            'import {lib_call_arg_param} from "'+p+'";');
        // Reify only the member reached through the recursive module
        // path. A namespace import exposed every callback to the cycle.
        const name=other.owner.id.split("::").at(-1)!;
        need(!scope.names.has(name),"scalar namespace collision");
        body+="\nexport const "+name+" = {"+other.name+"} as const;\n";
    }else{
        need(qualified[1]===other.owner.id.split("::").at(-1),"unaliased conversion module");
        extras.push('import {'+qualified[1]+'} from "'+ctx.link(other.owner)+'";');
    }
    ctx.provide(main.owner,"api",castBindings(s,scope.opcodes,backendTarget(ctx,find(param.owner,"Arch"))));
    const api=["FunctionCx","Value","Type","Signedness","types","FloatCC","AbiParam","match","unreachable"];
    if(software)api.push("BinOp","IntCC","Arch","MemFlagsData");
    else api.push("anyOf");
    return [...docs,'import {'+api.join(",")+'} from "./'+root+'";',...extras,
        'import {type_zero_value} from "'+z+'";',"",body].join("\n");
}
