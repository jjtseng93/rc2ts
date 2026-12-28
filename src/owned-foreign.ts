// A non-cloneable owner of one foreign pointer. Read the Rust constructor,
// foreign call and destructor together. Do not infer ownership from a name.
import {implementationItems} from "./associated-impl-syntax";
import {ensure} from "./body-inputs";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {members} from "./receiver-types";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {stringToken} from "./record-code";
import {ownedBindings} from "./owned-inputs";
import {substitute} from "./visitor-walker";

export type Parameter={name:string;type:string;ffi:string;value:string};
function parameter(row:Row,ns:string):Parameter{
  const name=typeName(row[0]),t=row.slice(2);
  ensure(row[1]===":"&&name!==ns,"invalid foreign parameter");
  if(shape(t,"&CStr"))return {name,type:"CStr",ffi:"*const c_char",value:name+".as_ptr()"};
  if(t.length===1&&(t[0]==="bool"||t[0]==="u64"))return {name,type:t[0],ffi:t[0],value:name};
  ensure(t.length===3&&t[0]===ns&&t[1]==="::","unknown foreign parameter type");
  return {name,type:ns+"."+typeName(t[2]),ffi:t[2],value:name};
}

function create(row:Row,a:Capture){
  const c=new MethodSyntax(row);
  c.need("pub","(","crate",")","fn","new");
  const args=parts(c.group("(")).map(t=>parameter(t,a.ns));
  const params=new Map(args.map(p=>[p.name,p]));
  ensure(args.length&&params.size===args.length,"duplicate or absent parameters");
  const rest=c.rest(),at=rest.indexOf("(",rest.indexOf("unsafe")+1);
  requireShape(rest.slice(0,at),`->Result<Self,@error<'static>>{
      let @ptr=unsafe{@ns::@create`,a);
  const input=new MethodSyntax(rest.slice(at));
  const values=parts(input.group("("),true).map(t=>{
    const p=params.get(t[0]);
    ensure(p&&t.join("")===p.value,"unverified operand");
    return p;
  });
  requireShape(input.rest(),`};NonNull::new(@ptr)
      .map(|@field|Self{@field})
      .ok_or_else(||@error::@failure{@key:SmallCStr::from(@triple)})}`,a);
  ensure(params.get(a.triple)?.type==="CStr"&&!params.has(a.ptr)&&!params.has(a.error)&&
    a.field!==a.ns,"invalid error input");
  return {args,values};
}

function access(row:Row,a:Capture){
  if(shape(row,"pub fn @raw(&self)->&@ns::@target{unsafe{self.@field.as_ref()}}",a))return;
  const literals:string[]=[];
  const body=row.map(t=>{
    const value=stringToken(t);
    if(value===undefined)return t;
    literals.push(value);
    return "part"+literals.length;
  });
  requireShape(body,`pub(crate) fn @test(&self,@features:@util::@feature<'_>)->bool{
    let @features=@features.into_iter().flat_map(|@feat|[part1,@feat,part2]).collect::<String>();
    unsafe{@ns::@check(self.@field.as_ref(),@features.as_ptr(),@features.len(),)}
  }`,a);
  ensure(literals.length===2,"unverified string collection");
  return literals;
}

export function ownedModel(tokens:Row){
  if(!tokens.includes("NonNull")||!tokens.includes("ok_or_else")||!tokens.includes("Drop"))return;
  const p=implementationItems(tokens,["struct","impl"]);
  if(!p||p.items.map(i=>i.kind).join()!=="struct,impl,impl")return;
  const [item,impl,drop]=p.items,a:Capture=Object.create(null);
  ensure(!item.d.attrs.length&&(item.d.vis==="pub"||shape(item.d.row.slice(0,item.d.start),"pub(crate)")),
    "invalid resource visibility or derives");
  requireShape(item.d.row.slice(item.d.start),"struct @owner{@field:NonNull<@ns::@target>,}",a);
  requireShape(impl.d.row.slice(0,2),"impl @owner",a);
  const methods=[...members(impl.d.row,2)];
  ensure(methods.length===2,"unsupported resource operations");
  const {args,values}=create(methods[0].row,a);
  const literals=access(methods[1].row,a);
  const d=drop.d.row;
  requireShape(d.slice(0,-2),"impl Drop for @owner{fn drop(&mut self){unsafe{@ns::@dispose(self.@field)"+(d.at(-3)===";"?"};":"; }"),a);
  ensure(d.at(-2)==="}"&&d.at(-1)==="}","invalid destructor");
  const imports=new Set(["std::ffi::CStr","std::ptr::NonNull","rustc_data_structures::small_c_str::SmallCStr",
    "crate::diagnostics::"+a.error,"crate::"+a.ns]);
  if(literals)imports.add("crate::"+a.util);
  ensure(p.groups.flat().every(u=>!u.glob&&u.local===u.path.at(-1)&&imports.delete(u.path.join("::")))&&!imports.size,
    "unexpected resource imports");
  return {p,a,args,values,literals,impl,drop,methods};
}
export type Owned=NonNullable<ReturnType<typeof ownedModel>>;

export function ownedForeign(tokens:Row,get:()=>RecordIndex,strict=false){
  try{
    const model=ownedModel(tokens);
    if(!model)return;
    const {p,a,args,values,literals,impl,drop,methods}=model;
    const spec=ownedBindings(get(),model);
    const emit=(s:string)=>substitute(s,a);
    const uses=["CStr","NonNull","SmallCStr",a.error,a.ns,...(literals?[a.util]:[]),"bool",
        ...(args.some(p=>p.type==="u64")?["u64"]:[]),"Result"];
    const notes=(at:number,pad="")=>p.notes(at).map(t=>pad+t);
    return [...notes(p.items[0].at),
      'import { '+uses.join(", ")+' } from '+JSON.stringify(spec)+';',"",
      ...notes(impl.at),
      emit("export class @owner {"),
      emit("    private constructor(private @field: NonNull<@ns.@target>, private @ns: @ns) {}"),
      emit("    static new("),
      ...args.map(p=>"        "+p.name+": "+p.type+","),
      emit("        @ns: @ns"),
      emit("    ): Result<@owner, @error<'static'>> {"),
      ...notes(impl.at+impl.d.row.indexOf("unsafe")+1,"        "),
      emit("        let @ptr = @ns.@create("),
      ...values.map(p=>"            "+p.value+","),
      "        );","",
      emit("        return NonNull.new(@ptr)"),
      emit("            .map(@field => new this(@field, @ns))"),
      emit("            .ok_or_else(() => @error.@failure({ @key: SmallCStr.from(@triple) }));"),
      "    }","",...notes(impl.at+3+methods[0].row.length+1,"    "),
      ...literals?[
        emit("    @test(@features: @util.@feature<'_'>): bool {"),
        "        let "+a.features+"_ = "+emit("@features.into_iter().flat_map(@feat => [")+
          JSON.stringify(literals[0])+", "+typeName(a.feat)+", "+JSON.stringify(literals[1])+"]).collect();",
        emit("        return this.@ns.@check("),
        emit("            this.@field.as_ref(),"),
        "            "+a.features+"_.as_ptr(),",
        "            "+a.features+"_.len(),",
        "        );",
      ]:[
        emit("    @raw(): @ns.@target {"),
        emit("        return this.@field.as_ref();"),
      ],"    }","",...notes(drop.at,"    "),
      "    [Symbol.dispose]() {",...notes(Infinity,"        "),
      emit("        this.@ns.@dispose(this.@field.take());"),
      "    }","}",""].join("\n");
  }catch(e){
    if(strict||!(e instanceof SyntaxError))throw e;
  }
}
