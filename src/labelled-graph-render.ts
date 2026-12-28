// A sequence of fallible Write calls and infallible scratch-buffer writes.
// Parse both traversal loops against the declared GraphWalk and Labeller
// bounds. Format templates and style mappings are read from the source.
import type {Entry} from "./associated-impl-syntax";
import {inside,read,type Captures} from "./choice-head";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {literal,type Tags} from "./labelled-graph-code";
import type {Notes} from "./labelled-graph-text";
import {typeName} from "./record-fields";
import {matchRows} from "./record-repetitions";
import {need} from "./traversal-model";

function quoted(s:string){
  return JSON.stringify(s).replaceAll("@","\\u0040");
}

// Interpolate exactly one named variable, or leave positional arguments for
// the shared formatting runtime. The generated template never evaluates
// text supplied as part of a Rust format string.
function raw(s:string){
  return "`"+s.replace(/[\\`$@\r\n]/g,c=>"\\u"+c.charCodeAt(0).toString(16).padStart(4,"0"))+"`";
}
function format(r:Row,n=0,name?:string){
  const s=literal(r);
  let count=0,text="";
  for(let i=0;i<s.length;){
    const c=s[i++];
    if(c!=="{"&&c!=="}"){text+=c;continue;}
    if(c===s[i]){text+=c;i++;continue;}
    const close=s.indexOf("}",i);
    need(c==="{"&&close>=i&&s.slice(i,close)===(name??""),"placeholder");
    if(name)text+="{"+name+"}";
    count++;i=close+1;
  }
  need(count===(name?1:n),"format arity");
  if(!name)return (r[0].startsWith("r")?raw:quoted)(n?s:text);
  need(s.split("{"+name+"}").length===2&&!s.includes("{{")&&!s.includes("}}"),"named template");
  return "`"+s.replace(/[\\`$@\r\n]/g,c=>"\\u"+c.charCodeAt(0).toString(16).padStart(4,"0"))
    .replace("{"+name+"}","${"+typeName(name)+"}")+"`";
}

function subst(a:Captures,text:string){
  return text.replace(/@(\w+)/g,(_,k)=>typeName(a[k][0]));
}

function colors(row:Row,key:string,values:Tags){
  const arms=matchRows(["match",key,...row],2),todo=new Set(values.tags);
  need(arms?.length,"fill color arms");
  const branches=arms.map(({pattern,expr},i)=>{
    const tag=read(pattern,"FillColor::@tag").tag[0];
    need(todo.delete(tag),"unique fill color");
    return (i<arms.length-1?key+" === FillColor."+tag+" ? ":"")+quoted(literal(expr));
  });
  need(!todo.size,"exhaustive fill color");
  return branches.join(" : ");
}

function traversal(row:Row,edge:boolean,env:Captures,style:Tags,values:Tags,opts:Tags,notes:Notes){
  const prefix=edge?`
    let @escaped=&@g.edge_label(@element).to_dot_string();
    write!(@w,@@pad)?;
    let @src=@g.source(@element);let @dst=@g.target(@element);
    let @sid=@g.node_id(&@src);let @tid=@g.node_id(&@dst);
    write!(@text,@@names,@sid.as_slice(),@tid.as_slice()).unwrap();
  `:`
    write!(@w,@@pad)?;
    let @id=@g.node_id(@element);
    let @escaped=&@g.node_label(@element).to_dot_string();
    write!(@text,@@names,@id.as_slice()).unwrap();
  `;
  const shape=edge?"":`if let Some(@shape)=@g.node_shape(@element){
    write!(@text,@@shapeFmt,&@shape.to_dot_string()).unwrap();
  }`;
  const a=read(inside(row),prefix+`
    if !@opts.contains(&RenderOption::@hide){write!(@text,@@label).unwrap();}
    let @style=@g.${edge?"edge_style":"node_style"}(@element);
    if !@opts.contains(&RenderOption::@skip)&&@style!=Style::@empty @@paint
    ${shape}
    writeln!(@text,@@endLine).unwrap();
    @w.write_all(&@text)?;
    @text.clear();
  `,env);
  need(style.unit.includes(a.empty[0])&&opts.unit.includes(a.hide[0])&&opts.unit.includes(a.skip[0]),"style flags");
  const write="write!(@text,@@styleFmt,@style.as_slice()).unwrap();";
  const b=read(inside(a.paint),edge?write:`
    if let Style::@filled(@color)=@style{
      let @fill=match @color @@cases;
      write!(@text,@@fillFmt).unwrap();
    }else{${write}}
  `,a);
  const title=edge?`            let @escaped = @g.edge_label(@element).to_dot_string()
            write(@w, ${format(a.pad)})
            let @src = @g.source(@element)
            let @dst = @g.target(@element)
            let @sid = @g.node_id(@src)
            let @tid = @g.node_id(@dst)
            write(@text, ${format(a.names,2)}, @sid.as_slice(), @tid.as_slice()).unwrap()`:
    `            write(@w, ${format(a.pad)})
            let @id = @g.node_id(@element)
            let @escaped = @g.node_label(@element).to_dot_string()
            write(@text, ${format(a.names,1)}, @id.as_slice()).unwrap()`;
  const plain=`write(@text, ${format(b.styleFmt,1)}, @style.as_slice()).unwrap()`;
  if(!edge)need(b.filled[0]===style.data,"filled style");
  const fill=edge?plain:`if (@style.tag === Styles.@filled) {
                    let @color = @style.value
${notes("FillColor",5)}                    let @fill = ${colors(b.cases,b.color[0],values)}
                    write(@text, ${format(b.fillFmt,0,b.fill[0])}).unwrap()
                } else {
                    ${plain}
                }`;
  const extra=edge?"":`            let @shape = @g.node_shape(@element)
            if (@shape !== null) {
                write(@text, ${format(b.shapeFmt,1)}, @shape.to_dot_string()).unwrap()
            }
`;
  return subst(b,`        for (let @element of @g.${edge?"edges":"nodes"}()) {
${title}
            if (!@opts.includes(RenderOption.@hide)) {
                write(@text, ${format(a.label,0,a.escaped[0])}).unwrap()
            }
            let @style = @g.${edge?"edge_style":"node_style"}(@element)
            if (!@opts.includes(RenderOption.@skip) && @style.tag != Styles.@empty) {
                ${fill}
            }
${extra}            writeln(@text, ${format(a.endLine)}).unwrap()
            @w.write_all(@text.str)
            @text.clear()
        }`);
}

export function renderer(d:Entry,options:boolean,style:Tags,values:Tags,opts:Tags,notes:Notes){
  const h=read(d.d.row,`pub fn @fn<'@a,@N,@E,@G,@W>(@g:&'@a @G,@w:&mut @W${options?",@opts:&[RenderOption]":""})->io::Result<()>
    where @N:Clone+'@a,@E:Clone+'@a,@G:Labeller<'@a,Node=@N,Edge=@E>+GraphWalk<'@a,Node=@N,Edge=@E>,@W:Write,@@body`);
  need(h.fn[0]===(options?"render_opts":"render"),"graph rendering function");
  const head=subst(h,`export function @fn<@a,@N,@E,@G,@W>(@g: @G & Labeller<@a,@N,@E> & GraphWalk<@a,@N,@E>, @w: @W & Write${options?", @opts: readonly RenderOption[]":""}): io.Result<void> {`);
  if(!options){
    read(h.body,"{render_opts(@g,@w,&[])}",h);
    return head+subst(h,"\n    return render_opts(@g,@w,[])\n}");
  }
  const a=read(inside(h.body),`writeln!(@w,@@open,@g.graph_id().as_slice())?;
    let mut @graph=Vec::new();let mut @content=Vec::new();let @font;
    if let Some(@name)=@opts.iter().find_map(|@opt|{
      if let RenderOption::@fontTag(@name)=@opt{Some(@name)}else{None}
    }){
      @font=format!(@@format);
      @graph.push(&@font[..]);@content.push(&@font[..]);
    }
    if @opts.contains(&RenderOption::@dark) @@theme
    if !(@graph.is_empty()&&@content.is_empty()){
      writeln!(@w,@@attrs,@graph.join(@@sep))?;
      let @joined=@content.join(@@space);
      writeln!(@w,@@nodes)?;writeln!(@w,@@edges)?;
    }
    let mut @text=Vec::new();
    for @n in @g.nodes().iter() @@nodeLoop
    for @e in @g.edges().iter() @@edgeLoop
    writeln!(@w,@@end)`,h);
  need(opts.unit.includes(a.dark[0])&&opts.data===a.fontTag[0],"render option tags");
  distinct([a.g,a.w,a.opts,a.graph,a.content,a.font,a.name,a.text].map(x=>x[0]));
  const theme=inside(a.theme),pushes:Row=[];
  for(let i=0;i<theme.length;i+=7){
    const p=read(theme.slice(i,i+7),"@dest.push(@@text);");
    need([a.graph[0],a.content[0]].includes(p.dest[0]),"attribute destination");
    pushes.push("            "+typeName(p.dest[0])+".push("+raw(literal(p.text))+")");
  }
  const inner=subst(a,`    try {
        writeln(@w, ${format(a.open,1)}, @g.graph_id().as_slice())
        let @graph = Vec.new()
        let @content = Vec.new()
        let @font
        let @name: Option<str> = None
        for (let @opt of @opts) {
            if (@opt && typeof @opt === "object") { @name = @opt.value; break }
        }
        if (@name !== None) {
            @font = ${format(a.format,0,a.name[0])}
            @graph.push(@font)
            @content.push(@font)
        }
        if (@opts.includes(RenderOption.@dark)) {
${pushes.join("\n")}
        }
        if (!(@graph.is_empty() && @content.is_empty())) {
            writeln(@w, ${format(a.attrs,1)}, @graph.join(${quoted(literal(a.sep))}))
            let @joined = @content.join(${quoted(literal(a.space))})
            writeln(@w, ${format(a.nodes,0,a.joined[0])})
            writeln(@w, ${format(a.edges,0,a.joined[0])})
        }
        let @text = Vec.new()`);
  return [head,inner,traversal(a.nodeLoop,false,{...a,element:a.n},style,values,opts,notes),
    traversal(a.edgeLoop,true,{...a,element:a.e},style,values,opts,notes),
    subst(a,"        return writeln(@w, "+format(a.end)+")"),"    } catch (e) { return io.fail(e) }","}"].join("\n");
}
