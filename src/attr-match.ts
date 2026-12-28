// Lower nested matches on mutable enum payloads. The path from one
// discriminant to the next follows the type of the actual tuple field.
// Each row describes the available runtime views of that enum. Verify its
// Rust declaration, the argument list, and the selected member before use.
import {matchArms,parts,top} from "./fragment";
import {groupEnd,rustTokens} from "./rust";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {memberName,typeName} from "./record-fields";
import {requireShape,shape,type Capture} from "./record-repetitions";
import type {RecordScope} from "./record-index";
import {need} from "./traversal-model";

type Layout={ [tag:string]:string };
const links:Record<string,Layout>={
  Annotatable:{Item:"Box<ast::Item>",AssocItem:"Box<ast::AssocItem>,AssocCtxt",Stmt:"ast::Stmt"},
  ItemKind:{Fn:"Box<Fn>",Const:"Box<ConstItem>",Static:"Box<StaticItem>"},
  AssocItemKind:{Fn:"Box<Fn>",Const:"Box<ConstItem>"},
  StmtKind:{Item:"Box<Item>"},
};
const child=new Map([["Item","ItemKind"],["AssocItem","AssocItemKind"],["Stmt","StmtKind"]]);

function tuple(scope:RecordScope,name:string,tag:string){
  const d=scope.source().items.get(name);
  need(d&&d.row[d.start]==="enum"&&Object.hasOwn(links[name],tag),"projected enum payload");
  const args=links[name][tag],pattern=rustTokens(tag+"("+args+")");
  const rows=parts(d.row.slice(d.row.indexOf("{")+1,-1));
  need(rows.some(r=>r.length===pattern.length&&pattern.every((v,i)=>r[i]===v)),"variant "+name+"."+tag);
  return {arity:parts(pattern.slice(2,-1)).length,type:args.split(",")[0].replace(/^Box<(.+)>$/,"$1").replace(/^ast::/,"")};
}

export function selectField(base:RecordScope,ast:RecordScope,row:Row,item:string){
  let selected="";
  function visit(body:Row,ty:string,receiver:string,level:number):string{
    const open=top(body,"{");
    const root=ty==="Annotatable",owner=root?base:ast;
    need(open<body.length&&groupEnd(body,open)===body.length,"borrowed match");
    requireShape(body.slice(0,open),root?"match &mut @value":"match &mut @value.kind",{value:receiver});
    const cases=matchArms(body.slice(open+1,-1));
    const fallback=cases.pop();
    need(fallback&&shape(fallback.pattern,"_")&&shape(fallback.value,"None"),"final fallback");
    const names=new Set<string>(),choices:string[]=[];
    // Repeated matches on a single enum would merge the callbacks at the
    // same indirect call. Use the disjoint named slots of that view instead.
    const slots=ty==="ItemKind";
    const pad="    ".repeat(level),indent=pad+"    ";
    for(const {pattern,value} of cases){
      const p=top(pattern,"(");
      need(p<pattern.length&&groupEnd(pattern,p)===pattern.length,"tuple pattern");
      const tag=memberName(pattern[p-1]);
      need(!names.has(tag)&&pattern.slice(0,p-1).join("")===(root?"":"ast::")+ty+"::","variant path");
      names.add(tag);
      const {type,arity}=tuple(owner,ty,tag),args=parts(pattern.slice(p+1,-1)).map(part=>{
        need(part.length===1,"payload binding");
        return typeName(part[0]);
      });
      need(args.length===arity,"variant arity");
      distinct([...args,"Some","None"]);
      const [name]=args,next=child.get(type);
      if(next){
        const pat=next==="ItemKind"?"({ kind: "+name+" })":args.length===1?name:"("+args.join(", ")+")";
        choices.push(tag+": "+pat+" =>"+(next==="ItemKind"?"":" ")+visit(value,next,name,level+1));
      }else{
        const a:Capture={name};
        requireShape(value,"Some(&mut @name.@key)",a);
        const d=ast.source().items.get(type);
        need(d&&d.row[d.start]==="struct"&&a.key==="define_opaque"&&(!selected||selected===a.key),"shared mutable member");
        const fields=parts(d.row.slice(d.row.indexOf("{")+1,-1));
        need(fields.some(f=>shape(f,"pub @key:Option<ThinVec<(NodeId,Path)>>",{key:a.key})),"list of node paths");
        selected=a.key;
        const access=receiver+"."+tag;
        choices.push(slots?access+" ? Some("+access+"."+a.key+")":tag+": "+name+" => Some("+name+"."+a.key+")");
      }
    }
    need(names.size===Object.keys(links[ty]).length,"missing projected variant");
    if(slots)return "\n"+indent+[...choices,"None"].join(" :\n"+indent);
    return receiver+(root?"":".kind")+".match({\n"+indent+[...choices,"_: () => None"].join(",\n"+indent)+"\n"+pad+"})";
  }
  return visit(row,"Annotatable",item,1);
}
