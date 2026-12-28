// Collection queries feed one MIR graph per result. A writer can nest
// graphs, add per-object settings and delegate the label to a fmt writer.
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {emit,labelBody,text} from "./drawing-label";
import {dotInputs} from "./drawing-providers";
import {parts,type Row} from "./item-syntax";
import {method} from "./receiver-types";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {bindingParts,statements} from "./visitor-syntax";
import {substitute} from "./visitor-walker";

const reserved=new Set(["r","write","writeln","io","iterator","Ok","fmt","FmtBuf","GraphvizSettings","Write","Body","TyCtxt","bool"]);
function unique(n:Capture){
  const used=new Set<string>();
  for(const [role,key] of Object.entries(n)){
    if(role==="html"||role==="life")continue;
    need(!used.has(key)&&!reserved.has(typeName(key)),"shadowed graph writer name "+key);
    used.add(key);
  }
}
function header(entry:Entry,syntax:string,base:Capture){
  const n={...base},fn=method(entry.d);
  need(fn?.body,"missing writer body");
  requireShape(entry.d.row.slice(0,-fn.body.length-1),syntax,n);
  unique(n);
  return {n,body:fn.body,offset:entry.at+entry.d.row.length-fn.body.length-1};
}
type Parsed=ReturnType<typeof header>;
function writeAll({body,n}:Parsed){
  const rows=[...statements(body)];
  need(rows.length===6,"expected graph collection and writer loop");
  const [query,selector,before,loop,after,end]=rows;
  requireShape(query.head,`let @list=@cx.mir_keys(()).iter().filter(|&&@id| !@cx.is_trivial_const(@id))
    .flat_map(|&@id|{if @cx.is_const_fn(@id){
      vec![@cx.optimized_mir(@id),@cx.mir_for_ctfe(@id)]
    }else{vec![@cx.instance_mir(ty::InstanceKind::Item(@id.to_def_id()))]}}).collect::<Vec<_>>()`,n);
  requireShape(selector.head,"let @sub=@list.len()>1",n);
  need(loop.kind==="for"&&loop.block&&end.tail&&end.head.join("")==="Ok(())","missing graph loop");
  requireShape(loop.head,"@item in @list",n);
  requireShape(loop.block,"@single(@cx,@item,@sub,@sink)?;",n);
  const wrapper=(x:typeof before)=>{
    need(x.kind==="if"&&!x.otherwise&&x.block&&x.head.join("")===n.sub,"conditional wrapper");
    const b=x.block;
    need(b.length===9&&b.slice(0,5).join("")==="writeln!("+n.sink+","&&b.slice(-3).join("")===")?;","wrapper statement");
    const t=text([b[5]]).replaceAll("{{","{").replaceAll("}}","}");
    need(t.replaceAll("{","{{").replaceAll("}","}}")===text([b[5]]),"invalid braces");
    return JSON.stringify(t);
  };
  unique(n);
  const prefix=wrapper(before),suffix=wrapper(after);
  const code=substitute(`export function @all<@writer extends Write>(@cx: TyCtxt<unknown>, @sink: @writer): io.Result<void> {
    let @list = iterator(@cx.mir_keys())
        .filter(@id => !@cx.is_trivial_const(@id))
        .flat_map(@id => {
            if (@cx.is_const_fn(@id)) {
                return [@cx.optimized_mir(@id), @cx.mir_for_ctfe(@id)];
            } else {
                return [@cx.instance_mir({ tag: "Item", data: @id.to_def_id() })];
            }
        }).collect();
    let @sub = @list.length > 1;
    if (@sub) {
        let r = writeln(@sink, $prefix);
        if (!r.ok) return r;
    }
    for (let @item of @list) {
        let r = @single(@cx, @item, @sub, @sink);
        if (!r.ok) return r;
    }
    if (@sub) return writeln(@sink, $suffix);
    return Ok();
}`,n);
  return code.replace(/\$(prefix|suffix)/g,(_,k)=>k==="prefix"?prefix:suffix);
}

function writeOne({n,body,offset}:Parsed,notes:(end:number)=>Row){
  const out:Row=[],env=new Map<string,string>();
  const line=(s:string)=>out.push(substitute(s,n));
  line("export function @single<$@life, @writer extends Write>(@cx: TyCtxt<$@life>, @body: Body<unknown>, @sub: bool, @sink: @writer): io.Result<void> {");
  let written=false,returned=false;
  for(const stmt of statements(body)){
    out.push(...notes(offset+stmt.at+1).map(indent));
    const {kind,head}=stmt;
    if(kind==="let"){
      const {pattern,value,mut}=bindingParts(head),key=typeName(pattern[0]);
      need(pattern.length===1&&!reserved.has(key)&&!env.has(key)&&!Object.values(n).includes(key),"shadowed setting");
      const bind=(type:string,code:string)=>{env.set(key,type);out.push("    let "+key+" = "+code+";");};
      if(!mut&&value[0]==="format"){
        need(value[1]==="!"&&value[2]==="("&&value.at(-1)===")","invalid font format");
        const args=parts(value.slice(3,-1),true);
        need(args.length===2,"font capture");
        requireShape(args[1],"@cx.sess.opts.unstable_opts.graphviz_font",n);
        bind("String",emit(text(args[0]),[n.cx+".sess.opts.unstable_opts.graphviz_font"]));
      }else if(mut&&value[0]==="vec"){
        const a={...n};
        requireShape(value,"vec![&@font[..]]",a);
        need(env.get(a.font)==="String","expected font");
        bind("Vec","["+a.font+"]");
      }else if(!mut&&shape(value,"@cx.sess.opts.unstable_opts.graphviz_dark_mode",n)){
        bind("bool",n.cx+".sess.opts.unstable_opts.graphviz_dark_mode");
      }else if(mut&&value.join("")==='String::from("")'){
        bind("Buffer","FmtBuf.new()");
      }else if(!mut&&shape(value,"@builder(@cx,@body)",n)){
        bind("Graph",substitute("@builder(@cx, @body)",n));
      }else if(!mut&&value[0]==="GraphvizSettings"&&value[1]==="{"&&value.at(-1)==="}"){
        need(written,"missing label write");
        out.push("    let "+key+": GraphvizSettings = {");
        const fields=new Set(["graph_attrs","node_attrs","edge_attrs","graph_label"]);
        for(const field of parts(value.slice(2,-1),true)){
          const a={...n};
          need(fields.delete(field[0]),"invalid graph setting");
          if(field[0]==="graph_label"){
            requireShape(field,"graph_label:Some(@buf)",a);
            out.push("        graph_label: "+n.buf+".finish(),");
          }else{
            need(field.length===11&&field.slice(0,4).join("")===field[0]+":Some("&&
              field.slice(5,8).join("")===".join("&&field.slice(-2).join("")==="))"&&env.get(field[4])==="Vec","setting vector");
            out.push("        "+field[0]+": "+field[4]+".join("+JSON.stringify(text([field[8]]))+"),");
          }
        }
        need(!fields.size,"missing settings");
        out.push("    };");env.set(key,"Settings");
      }else throw SyntaxError("unverified graph setting "+key);
    }else if(kind==="if"&&stmt.block&&!stmt.otherwise){
      need(head.length===1&&env.get(head[0])==="bool","unknown color condition");
      out.push("    if ("+head[0]+") {");
      for(const item of statements(stmt.block)){
        const row=item.head;
        need(!item.tail&&row.length===6&&env.get(row[0])==="Vec"&&row.slice(1,4).join("")===".push("&&row[5]===")","expected attribute push");
        out.push("        "+row[0]+".push("+JSON.stringify(text([row[4]]))+");");
      }
      out.push("    }");
    }else if(stmt.tail){
      requireShape(head,"@graph.to_dot(@sink,&@settings,@sub)",n);
      need(env.get(n.graph)==="Graph"&&env.get(n.settings)==="Settings","missing graph");
      line("    return @graph.to_dot(@sink, @settings, @sub);");
      returned=true;
    }else{
      const msg=text(head.slice(-4,-3)),copy=head.slice();
      copy[copy.length-4]="message";
      requireShape(copy,"@label(@cx,@body,&mut @buf).map_err(|_|io::Error::other(message))?",n);
      need(!written&&env.get(n.buf)==="Buffer","label buffer");
      written=true;
      out.push(substitute("    if (!@label(@cx, @body, @buf).ok) return io.other(",n)+JSON.stringify(msg)+");");
    }
  }
  need(returned,"expected DOT output");
  return [...out,"}"].join("\n");
}

export function drawingWriters(tokens:Row,index:()=>RecordIndex){
  if(!tokens.includes("GraphvizSettings")||!tokens.includes("gsgdt"))return;
  const plan=implementationItems(tokens,["fn"],false);
  if(!plan||plan.items.length!==4)return;
  const {groups,items,notes}=plan;
  const [io,host,alias,helper,glob]=groups;
  need(groups.length===5&&io.length===2&&io.map(u=>u.local).join()==="io,Write"&&
    host.length===1&&host[0].path.join(".")==="gsgdt.GraphvizSettings"&&host[0].local==="GraphvizSettings"&&
    alias.length===1&&alias[0].path.join(".")==="rustc_graphviz"&&helper.length===1&&!helper[0].glob&&
    glob.length===1&&glob[0].glob&&glob[0].path.join(".")==="crate.mir","unexpected drawing imports");
  const n:Capture={dot:alias[0].local,builder:helper[0].local};
  const escape=header(items[3],"fn @escape<@param:Debug>(@val:&@param)->String{",n);
  const args=escape.body;
  need(args.length===11&&args[0]===n.dot&&args[1]==="::"&&args.slice(3,7).join("")==="(&format!"&&
    args[7]==="("&&text([args[8]])==="{"+escape.n.val+":?}"&&args.slice(9).join("")==="))","unsupported escape");
  n.escape=escape.n.escape;
  n.html=typeName(args[2]);
  const label=header(items[2],`fn @label<'@life,@writer:std::fmt::Write>(
    @cx:TyCtxt<'@life>,@body:&Body<'_>,@sink:&mut @writer,)->std::fmt::Result{`,n);
  n.label=label.n.label;
  const one=header(items[1],`pub fn @single<'@life,@writer>(@cx:TyCtxt<'@life>,@body:&Body<'_>,
    @sub:bool,@sink:&mut @writer,)->io::Result<()> where @writer:Write,{`,n);
  n.single=one.n.single;
  const all=header(items[0],`pub fn @all<@writer>(@cx:TyCtxt<'_>,@sink:&mut @writer)->io::Result<()> where @writer:Write,{`,n);
  const out=[...notes(all.offset),writeAll(all),"",...notes(one.offset),writeOne(one,notes),"",...notes(label.offset),
    substitute("function @label<$@life, @writer extends fmt.Formatter>(@cx: TyCtxt<$@life>, @body: Body<unknown>, @sink: @writer): fmt.Result {",label.n),
    indent(labelBody(label.n,notes,label.offset,label.body)),"}","",...notes(Infinity),
    substitute("function @escape<@param extends fmt.Debug>(@val: @param): string {",escape.n),
    substitute("    return @dot.@html(FmtBuf.debug(@val));",{...n,...escape.n}),"}",""];
  const dep=dotInputs(index(),n.dot,n.html,n.builder);
  return [
    'import { io, Write, GraphvizSettings, write, writeln, Ok, iterator, FmtBuf, debug_fmt as fmt, bool } from "@rc2ts/collections";',
    'import * as '+n.dot+' from "'+dep.html+'";',
    'import { '+n.builder+' } from "'+dep.builder+'";',
    'import { TyCtxt, Body } from "'+dep.types+'";',"",...out,
  ].join("\n");
}
