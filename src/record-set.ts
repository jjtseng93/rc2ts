import {ensure} from "./body-inputs";
import {binding} from "./host-project";
import type {Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {stringToken} from "./record-code";
import {recordDeclarations,type Declaration,type RecordIndex} from "./record-index";
import {shape,type Capture} from "./record-repetitions";
import {enumCases,key,record,setInputs} from "./record-set-inputs";
import {report} from "./record-set-report";
import {groupEnd} from "./rust";

function display(row:Row,n:Capture,cases:Row){
  const start=row.indexOf("match")+3;
  ensure(shape(row.slice(0,start),`
    impl std::fmt::Display for @fieldKind{
      fn fmt(&self,@w:&mut std::fmt::Formatter<'_>)->std::fmt::Result{
        match self{
  `,n),"expected field Display");
  const {fieldKind,w}=n;
  const code=["function display(self: "+fieldKind+") {","    switch (self) {"];
  const c=new MethodSyntax(row.slice(start)),remaining=new Set(cases);
  while(c.peek()!=="}"){
    c.need(fieldKind,"::");const id=c.take();
    c.need("=>","write","!","(",w,",");
    const label=stringToken(c.take());
    ensure(remaining.delete(id)&&label!==undefined&&!/[{}]/.test(label),"invalid field label");
    c.need(")",",");
    code.push("        case "+fieldKind+"."+id+": return "+JSON.stringify(label)+";");
  }
  c.need("}","}","}");c.done();
  ensure(!remaining.size,"incomplete field labels");
  return [...code,"    }","}","export function fmt_field(self: "+fieldKind+", "+w+
    ": fmt.Formatter): fmt.Result { return "+w+".write_str(display(self)); }"];
}

function declarations(items:Declaration[],n:Capture){
  const [variant,size,fieldKind,field,data,info,stats]=items;
  ensure(shape(variant.row.slice(variant.start),`
    struct @variantTy{pub @name:Option<Symbol>,pub @kind:@sizeTyKind,pub @size:u64,
      pub @align:u64,pub @fields:Vec<@fieldTy>,}
  `,n)&&shape(field.row.slice(field.start),`
    struct @fieldTy{pub @kind:@fieldKind,pub @name:Symbol,pub @offset:u64,pub @size:u64,
      pub @align:u64,pub @typeName:Option<Symbol>,}
  `,n)&&shape(info.row.slice(info.start),`
    struct @infoTy{pub @kind:@dataTy,pub @description:String,pub @align:u64,pub @overall:u64,
      pub @packed:bool,pub @opt:Option<u64>,pub @variants:Vec<@variantTy>,}
  `,n)&&shape(stats.row,`#[derive(Default)] pub struct @stats{pub @set:Lock<FxHashSet<@infoTy>>,}`,n),
    "invalid nested size records");
  const records=new Map<string,ReturnType<typeof record>>(),enums=new Map<string,Row>();
  for(const d of [variant,field,info])records.set(d.row[d.start+1],record(d));
  for(const [index,d] of [size,fieldKind,data].entries()){
    const name=d.row[d.start+1];
    ensure(name===[n.sizeTyKind,n.fieldKind,n.dataTy][index],"undeclared record tag");
    enums.set(name,enumCases(d));
  }
  return {records,enums};
}

function collection(row:Row,n:Capture,cases:Row){
  ensure(shape(row,`
    pub fn @collect<@S:ToString>(
      &self,@kind:@dataTy,@arg:@S,@align:@alignTy,@overall:@sizeTy,@packed:bool,
      @opt:Option<@sizeTy>,mut @variants:Vec<@variantTy>,
    ){
      if @kind!=@dataTy::@ordered{@variants.sort_by_key(|@info|cmp::Reverse(@info.@size));}
      let @info=@infoTy{
        @kind,@description:@arg.to_string(),@align:@align.@bytes(),@overall:@overall.@bytes(),@packed,
        @opt:@opt.map(|@s|@s.@bytes()),@variants,
      };
      self.@set.borrow_mut().insert(@info);
    }
  `,n)&&cases.includes(n.ordered),"unsupported grouped insertion");
  const {collect,S,kind,dataTy,arg,align,alignTy,overall,sizeTy,packed,opt,variants,variantTy,ordered,
    size,info,infoTy,description,bytes,set}=n;
  return `    ${collect}<${S} extends ToString>(
        ${kind}: ${dataTy},
        ${arg}: ${S},
        ${align}: ${alignTy},
        ${overall}: ${sizeTy},
        ${packed}: bool,
        ${opt}: Option<${sizeTy}>,
        ${variants}: Vec<${variantTy}>,
    ) {
        if (${kind} !== ${dataTy}.${ordered}) {
            ${variants}.sort((a, b) => cmp.compare(b.${size}, a.${size}));
        }
        const ${info}: ${infoTy} = {
            ${kind},
            ${description}: to_string(${arg}),
            ${align}: ${align}.${bytes}(),
            ${overall}: ${overall}.${bytes}(),
            ${packed},
            ${opt}: ${opt}?.${bytes}() ?? None,
            ${variants},
        };
        using ${set} = this.${set}.borrow_mut();
        ${set}.insert(${info});
    }`;
}

export function recordSet(tokens:Row,ctx:RecordIndex,checked:boolean){
  const row=tokens.filter(x=>!x.startsWith("//")),src=recordDeclarations(row),n:Capture=Object.create(null);
  const decls=[...src.items.values()],[fmt,impl]=src.implementations;
  ensure(decls.length===7&&src.implementations.length===2,"unexpected report module");
  const all=[...src.uses,...decls.slice(0,3).map(d=>d.row),fmt.row,...decls.slice(3).map(d=>d.row),impl.row];
  ensure(all.flat().join(" ")===row.join(" ")&&row.join(" ")===ctx.scope.source().tokens.join(" "),"unrecognized report items");
  const {records,enums}=declarations(decls,n);
  const label=display(fmt.row,n,enums.get(n.fieldKind)!);
  const body=impl.row,split=groupEnd(body,body.indexOf("{",3));
  ensure(shape(body.slice(0,3),"impl @stats{",n)&&groupEnd(body,2)===body.length,"invalid report methods");
  const cases=enums.get(n.dataTy)!;
  const collect=collection(body.slice(3,split),n,cases);
  const print=report(body.slice(split,-1),n,cases,checked);
  const names=[...Object.keys(n).filter(k=>!["s","f","w","bytes","ordered"].includes(k)).map(k=>n[k]),
    "line","display","fmt_field","cmp","print","println","match","to_string","Lock","FxHashSet","Symbol",
    "Option","Vec","fmt","bool","u64","None","assert","panic","ToString","__"];
  ensure(new Set(names).size===names.length&&n.w!=="display"&&n.set!==n.print&&n.collect!==n.print,
    "shadowed report identifier");
  const imports=setInputs(ctx,src.uses,n);
  const out:Row=[...imports,""];
  for(const item of all){
    if(item===fmt.row)out.push(...label,"");
    else if(item===impl.row)out.push(collect,"",print,"}");
    else{
      const d=decls.find(d=>d.row===item);
      if(!d)continue;
      const id=binding(item[d.start+1]),tags=enums.get(id);
      if(tags)out.push("export enum "+id+" {",...tags.map(x=>"    "+x+","),"}","");
      else if(id===n.stats)out.push("export class "+id+" {","    readonly "+n.set+
        " = new Lock(new FxHashSet<"+n.infoTy+">("+key(n,records)+"));","");
      else out.push(...records.get(id)!.text,"");
    }
  }
  return annotate(tokens,n,out.join("\n"));
}

// Keep field notes beside the corresponding public property. Notes on the
// stable sorts and the conditional print fragments belong in the method.
function annotate(tokens:Row,n:Capture,output:string){
  const lines=output.split("\n");
  let start=0;
  for(let i=0;i<tokens.length;){
    if(!tokens[i].startsWith("//")){i++;continue;}
    const notes:Row=[];
    while(tokens[i]?.startsWith("//"))notes.push(tokens[i++].replace(/[\r\u2028\u2029]/g," "));
    const [v,a,b]=tokens.slice(i,i+3);
    let anchor="";
    if(v==="pub"&&b===":")anchor=a===n.set?"readonly "+a+" ":a+":";
    else if(v==="if")anchor="if ("+a+" ";
    else if(v==="#")anchor="const "+n.sorted+" ";
    else if(v===n.sorted)anchor=n.sorted+".sort(";
    else if(v==="let"&&a==="mut")anchor=b===n.fields?"const $"+b+" ":"let "+b+" ";
    else if(v==="print")anchor="line = ";
    let skip=v==="print"?tokens.slice(0,i).filter(t=>t==="print").length:0;
    const index=lines.findIndex((s,j)=>(v==="print"||j>=start)&&s.trimStart().startsWith(anchor)&&skip--===0);
    if(index<0){lines.push(...notes);continue;}
    const pad=lines[index].match(/^ */)![0];
    lines.splice(index,0,...notes.map(v=>pad+v));
    start=index+notes.length+1;
  }
  return [...lines,""].join("\n");
}
