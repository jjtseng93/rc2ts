// syn's Expr parser returns a syntax tree, not the value of the expression.
// These consumers inspect only Expr::Lit or interpolate Expr back into quote!.
// Preserve precedence, parentheses and literal spelling without evaluating it.
import {type Cursor,identifier,literalKind} from "./host-syn-buffer";

function group(input:Cursor){
  const open=input.peek();
  if(open!=="{"&&open!=="("&&open!=="[")input.error("expected delimiter");
  return input.group(open);
}
function expressions(input:Cursor){
  while(!input.is_empty()){
    expr(input);
    if(!input.consume(","))break;
  }
  input.finish();
}
function block(input:Cursor){
  while(!input.is_empty()){
    if(input.consume(";"))continue;
    expr(input);
    if(!input.consume(";"))break;
  }
  input.finish();
}
function operand(input:Cursor){
  const key=input.peek();
  if(literalKind(key))input.pos++;
  else if(key==="(")expressions(input.group("("));
  else if(key==="["){
    const values=input.group("[");
    if(!values.is_empty()){
      expr(values);
      if(values.consume(";"))expr(values);
      else if(values.consume(","))expressions(values);
    }
    values.finish();
  }else if(key==="{")block(input.group("{"));
  else if(key==="!"||key==="-"||key==="*"||key==="&"||key==="&&"){
    input.pos++;
    if(key==="&"||key==="&&")input.consume("mut");
    operand(input);
  }else if(key==="const"||key==="unsafe"){
    input.pos++;
    block(input.group("{"));
  }else if(key==="if"){
    input.pos++;
    expr(input);
    block(input.group("{"));
    if(input.consume("else")){
      if(input.peek()==="if")operand(input);
      else block(input.group("{"));
    }
  }else if(key==="::"||identifier(key)){
    if(key!=="::"&&!["crate","self","Self","super"].includes(key)){
      input.ident();
      input.pos--;
    }
    input.path();
    if(input.consume("!"))group(input);
  }else input.error("expected an expression");
  for(;;){
    if(input.peek()==="(")expressions(input.group("("));
    else if(input.peek()==="["){
      const index=input.group("[");
      expr(index);
      index.finish();
    }else if(input.consume(".")){
      if(/^\d+$/.test(input.peek()))input.pos++;
      else input.ident();
    }else if(!input.consume("?"))return;
  }
}
function expr(input:Cursor){
  operand(input);
  for(;;){
    if(input.consume("as"))input.path();
    else if(/^(?:[+\-*/%&|^<>]|&&|\|\||==|!=|<=|>=|<<|>>)$/.test(input.peek())){
      input.pos++;
      operand(input);
    }else return;
  }
}
export function expression(input:Cursor){
  const start=input.pos;
  expr(input);
  return input.buffer.tokens(start,input.pos);
}
