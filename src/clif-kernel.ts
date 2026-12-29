import {parts,top} from "./fragment";
import {groupEnd,identifierToken} from "./rust";
import {inside} from "./choice-head";
import {need} from "./traversal-model";
import {scalarArms,tupleGuard,scalarCase} from "./clif-branches";
import {stringToken,indent} from "./record-code";
import type {Row} from "./item-syntax";

const instr=new Set(("sextend uextend ireduce fcvt_from_sint fcvt_from_uint fcvt_to_sint_sat fcvt_to_uint_sat "+
    "fcmp select fpromote fdemote bitcast iconst icmp bxor_imm_u isplit iconcat icmp_imm_s icmp_imm_u fma").split(" "));
const members=new Set(("tcx sess target arch is_like_darwin data_layout pointer_size bits lib_call bcx func dfg "+
    "value_type is_int is_float wider_or_equal ins sext uext").split(" "));
const variants:Record<string,string[]>={
    Signedness:["Unsigned","Signed"],types:["I8","I16","I32","I64","I128","F16","F32","F64","F128"],
    Arch:["AArch64","X86_64","RiscV64","S390x"],BinOp:["Add","Sub","Mul","Div"],
    IntCC:["Equal","NotEqual","LessThan","SignedLessThan","SignedGreaterThan","SignedLessThanOrEqual","SignedGreaterThanOrEqual","UnsignedGreaterThan"],
    FloatCC:["Equal","NotEqual","LessThan","GreaterThan","LessThanOrEqual","GreaterThanOrEqual"],
    AbiParam:["new"],MemFlagsData:["new"],u64:["from"],
};

export interface ScalarSymbols{
    names:Set<string>; opcodes:Set<string>; used:Set<string>;
}
type Env=Map<string,string>;

function literal(t:string){
    const s=stringToken(t);
    need(s!==undefined,"expected string");
    return s;
}

export function scalarBlock(row:Row,params:Row,scope:ScalarSymbols){
    let sequence=0;
    const body=(row:Row,vars:Env,result:string):string=>{
        const gen=(t:Row):string=>{
            if(t[0]==="&")return gen(t.slice(t[1]==="mut"?2:1));
            for(const op of ["||","&&","==","!=","<"]){
                const pos=top(t,op);
                if(pos===t.length)continue;
                const l=gen(t.slice(0,pos)),r=gen(t.slice(pos+1));
                if((op==="=="||op==="!=")&&!r.startsWith("Arch."))return (op==="!="?"!":"")+l+".eq("+r+")";
                return l+" "+(op==="=="||op==="!="?op+"=":op)+" "+r;
            }
            if(t[0]==="matches"&&t[1]==="!"){
                const args=parts(inside(t.slice(2),"("));
                need(args.length===2&&args[0].length===1,"scalar predicate");
                return "("+scalarCase(args[1],gen,gen(args[0]))+")";
            }
            if(t[0]==="(")return "["+parts(inside(t,"(")).map(gen).join(", ")+"]";
            if(t[0]==="vec"&&t[1]==="!")return gen(t.slice(2));
            if(t[0]==="[")return "["+parts(inside(t,"[")).map(gen).join(", ")+"]";
            if(t[0]==="unreachable"||t[0]==="unimplemented"){
                need(t[1]==="!","expected diagnostic");
                const [first,...args]=parts(inside(t.slice(2),"("));
                const text=literal(first[0]);
                const values=args.map(gen);
                const msg=text.replace(/\{(\w+):\?\}/g,(_,id)=>{values.push(gen([id]));return "{:?}";});
                need(values.length===(msg.match(/\{:\?\}/g)??[]).length,"invalid diagnostic arguments");
                return t[0]+"("+[JSON.stringify(msg),...values].join(", ")+")";
            }
            if(t[0]==="i64"&&t[1]==="::"&&t[2]==="from"){
                const a=inside(t.slice(3),"(");
                need(/^(?:u(?:8|16)::MAX|i(?:8|16)::(?:MIN|MAX)asu32)$/.test(a.join("")),"integer limit");
                const bits=Number(a[0].slice(1)),sign=a[0][0]==="i";
                const n=a[2]==="MAX"?2**(bits-Number(sign))-1:2**32-2**(bits-1);
                return n+"n";
            }
            if(t.join("")==="0x8000_0000_0000_0000_u64asi64")return "-0x8000_0000_0000_0000n";
            if(t.length===1){
                if(t[0].startsWith('"'))return JSON.stringify(literal(t[0]));
                if(/^'[a-z]'$/.test(t[0]))return t[0];
                if(t[0]==="0"||t[0]==="0x8000")return t[0]+"n";
                if(t[0]==="32")return "32";
            }
            let id=t[0],i=1;
            if(t[1]==="::"){
                need(variants[id]?.includes(t[2])||scope.names.has(id+"::"+t[2]),"scalar path "+t.slice(0,3).join(""));
                scope.used.add(id);
                id+="."+t[2];
                i=3;
            }else if(vars.has(id))id=vars.get(id)!;
            else{
                need(scope.names.has(id),"unbound scalar operand "+id);
                scope.used.add(id);
            }
            while(i<t.length){
                if(t[i]==="("){
                    const j=groupEnd(t,i);
                    id+="("+parts(t.slice(i+1,j-1)).map(gen).join(", ")+")";i=j;
                }else if(t[i]==="."&&t[i+1]==="is_signed"&&t[i+2]==="("&&t[i+3]===")"){
                    id+=" === Signedness.Signed";i+=4;
                }else if(t[i]==="."){
                    const member=t[i+1];
                    if(instr.has(member))scope.opcodes.add(member);
                    else need(members.has(member),"unlinked scalar operation "+member);
                    id+="."+member;i+=2;
                }else if(t[i]==="["&&t[i+1]==="0"&&t[i+2]==="]"){
                    id+="[0]";i+=3;
                }else throw SyntaxError("unsupported scalar expression "+t.join(" "));
            }
            return id;
        };
        const emit=(t:Row,out:string):string=>{
            if(t[0]==="{")return body(inside(t),new Map(vars),out);
            if(t[0]==="return")return emit(t.slice(1),"return ");
            if(t[0]==="if"){
                const start=top(t,"{",1),end=groupEnd(t,start);
                const head="if ("+gen(t.slice(1,start))+") {\n"+indent(emit(t.slice(start,end),out))+"\n}";
                if(end===t.length)return head;
                need(t[end]==="else","condition tail");
                const other=t.slice(end+1),alt=emit(other,out);
                return head+" else "+(other[0]==="if"?alt:"{\n"+indent(alt)+"\n}");
            }
            if(t[0]==="match"){
                const start=top(t,"{",1),args=t.slice(1,start);
                const pair=args[0]==="(",name="m";
                need(!vars.has(name),"shadowed match input");
                const subject=pair?parts(inside(args,"(")).map(gen).join(", "):gen(args);
                const arms=scalarArms(inside(t.slice(start)));
                const bindPair=pair&&arms.some(x=>x.pattern.join("")!=="(_,_)");
                if(!bindPair){
                    const values=pair?parts(inside(args,"(")):[args];
                    need(values.length===(pair?2:1)&&values.every(x=>x.length===1&&vars.has(x[0])),"impure scalar subject");
                }
                const lines=bindPair?["let "+name+" = match("+subject+");"]:[];
                let closed=false;
                for(const {pattern,guard,body:arm} of arms){
                    need(!closed,"unreachable scalar arm");
                    let condition=pair?tupleGuard(pattern,gen,name):scalarCase(pattern,gen,subject);
                    if(guard.length){
                        need(!condition,"guarded literal pattern");
                        condition=gen(guard);
                    }
                    const local=new Map(vars);
                    if(!condition&&pair&&pattern.length>1&&pattern[1]!=="_")local.set(pattern[1],name+".first");
                    const rhs=body(arm[0]==="{"?inside(arm):arm,local,out);
                    const terminal=out==="return ";
                    const head=!terminal&&lines.length>Number(bindPair)?"else ":"";
                    const prefix=head+(condition?"if ("+condition+") ":"");
                    const simple=terminal&&(!condition||!rhs.includes("\n"));
                    lines.push(prefix+(simple?rhs:"{\n"+indent(rhs)+"\n}"));
                    closed=!condition;
                }
                need(closed||arms.map(a=>a.pattern.join("")).sort().join(",")==="Signedness::Signed,Signedness::Unsigned","nonexhaustive scalar match");
                if(!closed)lines[lines.length-1]=lines.at(-1)!.replace(/^(else )?if \([^)]*\) /,"$1");
                return lines.join("\n");
            }
            if(t[0]==="format"&&t[1]==="!"){
                const [format,...args]=parts(inside(t.slice(2),"(")),fields=new Map<string,string>(),lines:string[]=[];
                for(const arg of args){
                    need(arg[1]==="="&&arg[2]==="match"&&identifierToken(arg[0])&&!fields.has(arg[0]),"format field");
                    const v="$"+arg[0]+sequence++;
                    fields.set(arg[0],v);
                    lines.push("let "+v+";",emit(arg.slice(2),v+" = "));
                }
                const msg=literal(format[0]);
                need(/^__[a-z{}]+$/.test(msg),"unexpected symbol format");
                const symbol=msg.replace(/\{(\w+)\}/g,(_,id)=>{const value=fields.get(id);need(value,"unknown format key");fields.delete(id);return "${"+value+"}";});
                need(!fields.size&&!/[{}]/.test(symbol.replace(/\{\$\w+\}/g,"")),"invalid format");
                return lines.concat(out+"\x60"+symbol+"\x60;").join("\n");
            }
            const panic=t[0]==="unreachable"||t[0]==="unimplemented";
            return (panic?"":out)+gen(t)+";";
        };
        const lines:string[]=[];
        for(let i=0;i<row.length;){
            if(row[i]==="if"){
                const end=groupEnd(row,top(row,"{",i+1));
                if(end<row.length&&row[end]!=="else"){
                    lines.push(emit(row.slice(i,end),""));i=end;continue;
                }
            }
            if(row[i]!=="let"){
                const tail=row.slice(i,row.at(-1)===";"?-1:row.length);
                lines.push(emit(tail,result));break;
            }
            const eq=top(row,"=",i+1),end=top(row,";",eq+1);
            need(end<row.length,"expected scalar binding");
            const pat=row.slice(i+1,eq),value=row.slice(eq+1,end);
            const ids=pat[0]==="("?parts(inside(pat,"(")).map(p=>p.join("")):[pat.join("")];
            need(ids.every(identifierToken)&&new Set(ids).size===ids.length,"scalar binding pattern");
            const target=ids.map(id=>vars.has(id)||result===id+" = "?id+"$"+sequence++:id);
            const dest=target.length===1?target[0]:"["+target.join(", ")+"]";
            if(["if","match","format"].includes(value[0])){
                lines.push("let "+target.join(", ")+";",emit(value,dest+" = "));
            }else lines.push("let "+dest+" = "+gen(value)+";");
            ids.forEach((id,j)=>vars.set(id,target[j]));
            i=end+1;
        }
        return lines.join("\n");
    };
    return body(row,new Map(params.map(p=>[p,p])),"return ");
}

import {parts as fields} from "./item-syntax";
const types=new Map([
    ["&mutFunctionCx<'_,'_,'_>","FunctionCx"],["TyCtxt<'_>","TyCtxt"],["&mutFunctionBuilder<'_>","FunctionBuilder"],
    ...["AbiParam","Type","Value","Signedness","FloatCC","BinOp"].map(t=>[t,t] as const),
]);
function scalarType(row:Row):string{
    if(row[0]==="impl"&&row[1]==="FnOnce"){
        const end=groupEnd(row,2);
        need(row[end]==="->"&&row.at(-1)==="Value","invalid closure result");
        return "("+fields(row.slice(3,end-1)).map((r,i)=>"a"+i+": "+scalarType(r)).join(", ")+") => "+scalarType(row.slice(end+1));
    }
    const t=types.get(row.join(""));
    need(t,"unsupported scalar operand type "+row.join(" "));
    return t;
}

export function scalarFunction(row:Row,scope:ScalarSymbols){
    const i=row.indexOf("fn"),id=row[i+1];
    need((i===0||row.slice(0,i).join("")==="pub(crate)")&&identifierToken(id)&&row[i+2]==="(","scalar signature");
    const end=groupEnd(row,i+2),params:Row=[];
    const args=fields(row.slice(i+3,end-1)).map(p=>{
        need(p[1]===":"&&identifierToken(p[0])&&!params.includes(p[0]),"invalid parameter");
        params.push(p[0]);
        return p[0]+": "+scalarType(p.slice(2));
    });
    need(row[end]==="->","expected return type");
    const result=scalarType(row.slice(end+1,end+2));
    const body=scalarBlock(inside(row.slice(end+2)),params,scope);
    return (i?"export ":"")+"function "+id+"("+args.join(", ")+"): "+result+" {\n"+indent(body)+"\n}\n";
}
