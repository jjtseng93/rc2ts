import {GraphWalk,Labeller,Style,FillColor,Id,LabelText,render,render_opts,RenderOption} from "../output/rustc_graphviz/src/lib";
class Display extends Labeller<unknown,number,number> implements GraphWalk<unknown,number,number>{
  graph_id(){return Id.new("x").unwrap();}
  node_id(n:number){return Id.new("n"+n).unwrap();}
  node_label(n:number){return n===0?LabelText.label("🦀\n"):n===1?LabelText.html("<b>花</b>"):LabelText.EscStr("a\\x\n");}
  node_style(n:number){return n===1?Style.Filled(FillColor.Green):n===2?Style.Bold:Style.None;}
  node_shape(n:number){return n===1?LabelText.label("box"):null;}
  edge_style(){return Style.Dashed;}
  nodes(){return [0,1,2];}
  edges(){return [1];}
  source(e:number){return e;}
  target(e:number){return e+1;}
}
class Writer{
  result="";
  write_all(s:string){this.result+=s;}
}
const g=new Display(),w=new Writer();
render_opts(g,w,[RenderOption.DarkTheme,RenderOption.Fontname("Test"),RenderOption.NoEdgeLabels]).unwrap();
render(g,w).unwrap();
console.log(w.result);
