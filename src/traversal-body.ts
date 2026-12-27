import {outside,parts,parametersAt,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {recordFields,typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {fieldName,itemType,need} from "./traversal-model";
import {Ops,type Scope} from "./traversal-ops";

export class TraversalBody extends Ops {
  private binding(row:Row,vars:Scope){
    const mutable=row[1]==="mut",start=mutable?2:1;
    const eq=outside(row,"=",start),lhs=row.slice(start,eq),rhs=row.slice(eq+1);
    need(eq<row.length&&rhs.length,"invalid binding");
    if(lhs[1]==="{"){
      const m=this.m;
      need(m&&!m.data&&m.name===lhs[0]&&groupEnd(lhs,1)===lhs.length&&rhs.join("")==="self","invalid receiver pattern");
      const keys=parts(lhs.slice(2,-1)),remaining=new Set(m.fields.keys());
      const fields=keys.map(([name,...rest])=>{
        need(!rest.length&&remaining.delete(name),"invalid receiver field");
        this.bind(name,vars,this.type(m.fields.get(name)!.type),this.fn.receiver==="mut");
        return (fieldName(m,name)===name?"":fieldName(m,name)+": ")+name;
      });
      need(!remaining.size,"incomplete receiver pattern");
      return "let { "+fields.join(", ")+" } = this;";
    }
    need(lhs.length===1||lhs[1]===":","invalid traversal variable");
    const key=lhs[0];
    let ty=lhs.length===1?"":this.type(lhs.slice(2));
    let expr:string,tail="";
    if(rhs[0]==="vec"&&rhs[1]==="!"){
      need(rhs[2]==="["&&groupEnd(rhs,2)===rhs.length&&this.locals.has(rhs[3])&&!ty,"invalid local frame stack");
      const node=this.vars[0]+'["'+this.ctx.contract.slot+'"]';
      ty="Stack<"+rhs[3]+"<"+node+", Iterator<"+node+">>>";
      expr="Stack.of("+this.expr(rhs.slice(3,-1),vars)+")";
    }else if(rhs.at(-1)==="?"){
      need(this.fn.result[0]==="Option"&&rhs.slice(-4).join("")==="pop()?","unsupported propagation");
      expr=this.expr(rhs.slice(0,-1),vars);tail="\nif ("+key+" === None) return None;";
    }else expr=this.expr(rhs,vars);
    if(key==="_"){
      need(!ty&&!tail&&!mutable,"invalid discard");
      return expr+";";
    }
    this.bind(key,vars,ty,mutable);
    return "let "+key+(ty?": "+ty:"")+" = "+expr+";"+tail;
  }
  private control(row:Row,vars:Scope){
    const open=outside(row,"{");
    need(groupEnd(row,open)===row.length,"unsupported match suffix");
    const arms=parts(row.slice(open+1,-1),true),lines:Row=[],seen=new Set<string>();
    for(const [i,arm]of arms.entries()){
      const arrow=outside(arm,"=>"),pat=arm.slice(0,arrow);
      const variant=shape(pat,"Some(@enum::@key)");
      if(variant){
        need(this.ctx.types.get(variant.enum)?.variants.has(variant.key)&&!seen.has(variant.key),"unknown variant");
        seen.add(variant.key);
      }else need(pat.join("")==="_"&&i===arms.length-1,"invalid option pattern");
      lines.push((variant?"case "+variant.enum+"."+variant.key:"default")+": return "+this.expr(arm.slice(arrow+1),vars)+";");
    }
    need(seen.size+1===arms.length,"missing fallback pattern");
    return "switch ("+this.expr(row.slice(1,open),vars)+") {\n"+indent(lines.join("\n"))+"\n}";
  }
  private variants(row:Row,vars:Scope,base:number){
    const open=outside(row,"{");
    need(row.slice(open-4,open).join("")==="pop()?"&&this.fn.result[0]==="Option","invalid worklist match");
    const value=this.expr(row.slice(1,open-1),vars);
    const arms:Row=[],seen=new Set<string>();
    let tag="",id="",owner="",kind="";
    for(let i=open+1;i<row.length-1;){
      const arrow=outside(row,"=>",i),a=shape(row.slice(i,arrow),"@type { @key, @tag: @variant }");
      const fields=a&&this.ctx.types.get(a.type)?.fields;
      need(a&&fields?.size===2&&fields.has(a.key)&&fields.has(a.tag)&&a.tag!==a.key&&!seen.has(a.variant),"invalid event pattern");
      const t=fields.get(a.tag)!.type.join("");
      need(this.uses.get(a.variant)===t&&(!owner||owner===a.type&&tag===a.tag&&id===a.key),"inconsistent event pattern");
      tag=a.tag;id=a.key;owner=a.type;kind=t;
      seen.add(a.variant);
      const inner=new Map(vars),end=groupEnd(row,arrow+1);
      need(row[arrow+1]==="{","expected arm body");
      this.bind(id,inner);this.bind(tag,inner);
      const code=this.block(row.slice(arrow+2,end-1),inner,base+arrow+2,true);
      arms.push("case "+a.variant+": {\n"+indent(code+"\nbreak;")+"\n}");
      i=end+Number(row[end]===",");
    }
    need(seen.size&&this.ctx.types.get(kind)?.variants.size===seen.size,"incomplete event match");
    return "const $event = "+value+";\nif ($event === None) return None;\nconst { "+id+", "+tag+" } = $event;\n"+
      "switch ("+tag+") {\n"+indent(arms.join("\n"))+"\n}";
  }
  block(row:Row,vars:Scope,base:number,loop=false,label=""):string{
    const out:Row=[];
    for(let i=0;i<row.length;){
      const t=row[i];
      out.push(...this.notes(base+i));
      if(t==="struct"){
        const name=typeName(row[i+1]),p=parametersAt(row,i+2),end=groupEnd(row,p.end);
        need(p.params.length===2&&p.params.every(a=>a.length===1)&&!this.locals.has(name)&&row[p.end]==="{","invalid local record");
        const args=p.params.map(a=>typeName(a[0])),fields=recordFields(row.slice(p.end+1,end-1));
        const pairs=[...fields.values()].map(f=>{
          need(!f.vis&&!f.initial,"unsupported local field");
          return f.name+": "+itemType(f.type,this.ctx,args);
        });
        this.locals.set(name,[...fields.keys()]);
        out.push("type "+name+"<"+args.join(", ")+"> = { "+pairs.join(", ")+" };");
        i=end;continue;
      }
      if(t==="use"){
        const type=row[i+1],variants=this.ctx.types.get(type)?.variants;
        need(variants&&row[i+2]==="::"&&row[i+3]==="{","unverified local import");
        const end=groupEnd(row,i+3),names=parts(row.slice(i+4,end-1));
        for(const [name,...rest]of names){
          need(!rest.length&&variants.has(name)&&!vars.has(name),"ambiguous variant");
          this.bind(name,vars,type);this.uses.set(name,type);
        }
        need(row[end]===";","unterminated local import");
        out.push("const { "+names.flat().join(", ")+" } = "+type+";");
        i=end+1;continue;
      }
      if(["if","for","loop","'"].includes(t)){
        const open=outside(row,"{",i),end=groupEnd(row,open),head=row.slice(i,open),inner=new Map(vars);
        let header="",intro="",current=label;
        if(t==="if"){
          const test=head.slice(1),some=shape(test,"let Some(@id)=@id");
          const arm=shape(test.slice(0,8),"let ControlFlow::Break(@id)=");
          if(some)header="if ("+this.name(some.id,vars)+" !== None)";
          else if(arm){
            need(!vars.has(arm.id),"shadowed break value");
            this.bind(arm.id,inner);
            header="const "+arm.id+" = "+this.expr(test.slice(8),vars)+";\nif ("+arm.id+" !== undefined)";
          }else header="if ("+this.expr(test,vars)+")";
        }else if(t==="for"){
          need(head[2]==="in","expected iterator");
          const value=head[1]==="_"?"_":this.bind(head[1],inner);
          header="for (const "+value+" of "+this.expr(head.slice(3),vars)+")";
        }else if(t==="'"){
          const w=shape(head,"'@label:while let Some(@key)=@stack.last_mut()");
          need(w&&vars.get(w.stack)?.startsWith("Stack<")&&this.slots.has(w.stack),"invalid stack loop");
          current=typeName(w.label);this.bind(w.key,inner);
          header=current+": while (!"+w.stack+".is_empty())";
          intro="const "+w.key+" = "+w.stack+".last_mut();\n";
        }else{
          need(head.length===1,"invalid loop");
          header="for (;;)";
        }
        const nested=this.block(row.slice(open+1,end-1),inner,base+open+1,loop||t!=="if",current);
        out.push(header+" {"+(nested?"\n"+indent(intro+nested)+"\n":"")+"}");
        i=end;continue;
      }
      if(t==="match"){
        const rest=row.slice(i);
        out.push(rest.includes("?")&&loop?this.variants(rest,vars,base+i):this.control(rest,vars));
        break;
      }
      const end=outside(row,";",i),stmt=row.slice(i,end);
      if(t==="let"){
        need(end<row.length,"missing let terminator");
        out.push(this.binding(stmt,vars));
      }else if(t==="continue"){
        need(loop&&(stmt.length===1||label&&stmt.slice(1).join("")==="'"+label),"invalid loop label");
        out.push("continue"+(stmt.length>1?" "+label:"")+";");
      }else if(t==="return")out.push("return"+(stmt.length>1?" "+this.expr(stmt.slice(1),vars):"")+";");
      else if(stmt.includes("=")){
        const set=shape(stmt,"@table[@key]=@value");
        need(set&&/^Index(?:Vec|Slice)</.test(vars.get(set.table)??"")&&this.slots.has(set.table),"invalid assignment");
        out.push(set.table+".set("+this.name(set.key,vars)+", "+this.expr([set.value],vars)+");");
      }else out.push((end===row.length?"return ":"")+this.expr(stmt,vars)+";");
      i=end+1;
    }
    return out.join("\n");
  }
}
