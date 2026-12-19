import {item,top} from "./fragment";
import {select} from "./projection";
import {groupEnd} from "./rust";

export function formatBytecode(t:string[],b:string[],end:number,source:string[]){
  const count=item(t,"fn","make_count");
  select(count.body,"match count {FormatCount::Literal(n)=>(false,*n),FormatCount::Argument(arg)=>(true,argmap.insert_full((arg.index.unwrap_or(usize::MAX),ArgumentType::Usize),arg.span).0 as u16,),}");
  source.push(count.tokens.join(" "));
  const makeCount=`function make_count(count: FormatCount, argmap: FxIndexMap): [bool, u16] {
    if (count.tag === "Literal") return [false, count.text];
    let arg = count.data;
    return [true, argmap.insert_full(unwrap_or(arg.index, usize.MAX), ArgumentType.Usize, arg.span)];
}`;
  const pre=select(b.slice(end),
    "while !s.is_empty(){let len=s.floor_char_boundary(usize::from(u16::MAX));if len<0x80{bytecode.push(len as u8);}else{bytecode.push(0x80);bytecode.extend_from_slice(&(len as u16).to_le_bytes());}bytecode.extend(&s.as_bytes()[..len]);s=&s[len..];}incomplete_lit.clear();}",
    "FormatArgsPiece::Placeholder(p)=>{let i=bytecode.len();bytecode.push(0xC0);let position=argmap.insert_full((p.argument.index.unwrap_or(usize::MAX),ArgumentType::Format(p.format_trait),),p.span,).0 as u64;",
    "let o=&p.format_options;let align=match o.alignment{Some(FormatAlignment::Left)=>0,Some(FormatAlignment::Right)=>1,Some(FormatAlignment::Center)=>2,None=>3,};");
  const flags=b.indexOf("default_flags",end)-1,branch=top(b,"if",flags),close=groupEnd(b,top(b,"{",branch));
  const constants=b.slice(flags,branch).join("");
  if(!constants.startsWith("letdefault_flags=0x6000_0020;letflags:u32=o.fill.unwrap_or(' ')asu32|") ||
      !constants.endsWith("|align<<29;"))throw SyntaxError("format flags changed");
  const bits=constants.split("|").slice(1,-1).map((bit,i)=>{
    const m=/^\(\(?(o\.\w+)(?:==Some\((\w+)::(\w+)\)\)|\.is_some\(\))?asu32\)<<(\d+)$/.exec(bit);
    if(!m || Number(m[4])!==21+i)throw SyntaxError("format bit "+bit);
    let test=m[1];
    if(m[2])test+=" === "+m[2]+"."+m[3];
    else if(bit.includes("is_some"))test+=" !== None";
    return "                    | Number("+test+") << "+m[4];
  });
  if(bits.length!==8)throw SyntaxError("format option count");
  const options=["width","precision"].map((field,index)=>{
    const value=index+1,indirect=value+3;
    select(b.slice(branch,close),"if let Some(val)=&o."+field+" {let (indirect,val)=make_count(val,&mut argmap);if indirect||val!=0{bytecode[i]|=1<<"+value+"|(indirect as u8)<<"+indirect+";bytecode.extend_from_slice(&val.to_le_bytes());}}");
    return `                    if (o.${field} !== None) {
                        let [indirect, val] = make_count(o.${field}, argmap);
                        if (indirect || val !== 0) {
                            opcode |= 1 << ${value} | Number(indirect) << ${indirect};
                            bytecode.extend_from_slice(val, 2);
                        }
                    }`;
  });
  select(b.slice(branch,close),"if flags!=default_flags{bytecode[i]|=1;bytecode.extend_from_slice(&flags.to_le_bytes());");
  const rest=select(b.slice(close),
    "if implicit_arg_index!=position{bytecode[i]|=1<<3;bytecode.extend_from_slice(&(position as u16).to_le_bytes());}implicit_arg_index=position+1;}}}",
    'assert!(incomplete_lit.is_empty());bytecode.push(0);if argmap.len()>u16::MAX as usize{ctx.dcx().span_err(macsp,"too many format arguments");}let arguments=fmt.arguments.all_args();',
    "let elements=ctx.arena.alloc_from_iter(arguments.iter().map(|arg|{let arg_expr=ctx.lower_expr(&arg.expr);",
    "}));let args_tuple=ctx.arena.alloc(ctx.expr(macsp,hir::ExprKind::Tup(elements)));",
    "let template=ctx.expr_byte_str(macsp,ByteSymbol::intern(&bytecode));let call={let new=ctx.arena.alloc(ctx.expr_lang_item_type_relative(macsp,LangItem::FormatArguments,sym::new,));",
    "let new_args=ctx.arena.alloc_from_iter([template,args]);ctx.expr_call(macsp,new,new_args)};", "call");
  const tail=`            let bytes = as_bytes(s);
            while (bytes.length) {
                let len = floor_char_boundary(bytes, 0xffff);
                if (len < 0x80) {
                    bytecode.push(len);
                } else {
                    bytecode.push(0x80);
                    bytecode.extend_from_slice(len, 2);
                }
                bytecode.extend(bytes, len);
                bytes = bytes.subarray(len);
            }
            incomplete_lit.clear();
        } else {
            let p = piece.placeholder;
            let i = bytecode.length;
            let opcode = 0xC0;
            bytecode.push(opcode);
            let position = argmap.insert_full(unwrap_or(p.argument.index, usize.MAX), ArgumentType.Format(p.format_trait), p.span);
            let o = p.format_options;
            let align = o.alignment === FormatAlignment.Left ? 0
                : o.alignment === FormatAlignment.Right ? 1
                : o.alignment === FormatAlignment.Center ? 2 : 3;
            let default_flags = 0x6000_0020;
            let flags = (o.fill ?? " ").codePointAt(0)!
${bits.join("\n")}
                    | align << 29;
            if (flags !== default_flags) {
                opcode |= 1;
                bytecode.extend_from_slice(flags, 4);
${options.join("\n")}
            }
            if (implicit_arg_index !== position) {
                opcode |= 1 << 3;
                bytecode.extend_from_slice(position, 2);
            }
            bytecode.set(i, opcode);
            implicit_arg_index = position + 1;
        }
    }
    if (!incomplete_lit.is_empty()) throw Error();
    bytecode.push(0);
    if (argmap.length > 0xffff) throw SyntaxError("too many format arguments");
    let arguments_ = fmt.arguments.all_args();
    let elements = ctx.arena.alloc_from_iter(arguments_.map(arg => {
        let arg_expr = ctx.lower_expr(arg.expr);
        return arg_expr;
    }));
    let args_tuple = ctx.arena.alloc(ctx.expr(macsp, hir.ExprKind.Tup(elements)));
    let template_expr = ctx.expr_byte_str(macsp, ByteSymbol.intern(bytecode, argmap));
    let new_ = ctx.arena.alloc(ctx.expr_lang_item_type_relative(
        macsp, LangItem.FormatArguments, symbols.new,
    ));
    let new_args = ctx.arena.alloc_from_iter([template_expr, args_tuple]);
    let call = ctx.expr_call(macsp, new_, new_args);
    return call.kind;
}`;
  return {makeCount,tail,rs:[...pre,...b.slice(flags,close),...rest]};
}
