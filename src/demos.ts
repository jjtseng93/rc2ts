// Default arguments and descriptions follow the table in README.md.
// Expected output is independent of the compiler that is being checked.
interface Demo {
  defaults:string;
  description:string;
  output:string;
  args:string[];
  withArgs:string;
}
const pair=["6","4"],triple=["6","4","2"];
export const demos=new Map<string,Demo>([
  ["hello",{
    defaults:"world",description:"問候指定名字，支援中文與 emoji",
    output:"Hello, world!",args:["小明🦀"],withArgs:"Hello, 小明🦀!",
  }],
  ["arithmetic",{
    defaults:"10 20",description:"兩數相加",
    output:"30",args:pair,withArgs:"10",
  }],
  ["control_flow",{
    defaults:"20 1071 462",description:"Fibonacci 索引及求 GCD 的兩數",
    output:"fib(20) = 6765\ngcd(1071, 462) = 21",args:triple,withArgs:"fib(6) = 8\ngcd(4, 2) = 2",
  }],
  ["tree",{
    defaults:"5 12 20",description:"第一個葉值加倍後求樹的總和",
    output:"🌳 42\n12 4 4\n24 8",args:triple,withArgs:"🌳 18\n12 4 4\n24 8",
  }],
  ["slices",{
    defaults:"4 13 21",description:"第一個值加倍後求切片總和",
    output:"3 42 🌱\n10 true false",args:triple,withArgs:"3 18 🌱\n10 true false",
  }],
  ["pointers",{
    defaults:"5 4 2",description:"起始值加上增量後乘以倍率",
    output:"18",args:triple,withArgs:"20",
  }],
  ["drops",{
    defaults:"8 13 5",description:"複製座標後修改原本的 x，對照新舊值",
    output:"moved 2\ndrop 2\ndrop 3\n5 8 13\ndrop 1",args:triple,
    withArgs:"moved 2\ndrop 2\ndrop 3\n2 6 4\ndrop 1",
  }],
  ["generics",{
    defaults:"20 2",description:"第一個值加倍再加第二個值，顯示批次長度",
    output:"🦀 42 2",args:pair,withArgs:"🦀 16 2",
  }],
  ["iterator",{
    defaults:"1 7",description:"從起點累加至終點之前，顯示總和與停止位置",
    output:"🌱 21 7",args:pair,withArgs:"🌱 0 6",
  }],
  ["closures",{
    defaults:"2 40 14",description:"指定偏移量及兩個輸入，分別加上原偏移量和乘上更新後的偏移量",
    output:"✨ 42 42",args:triple,withArgs:"✨ 10 14",
  }],
  ["dispatch",{
    defaults:"21 8",description:"透過兩種實作將第一個值加倍、第二個值加二",
    output:"🎯 42 10",args:pair,withArgs:"🎯 12 6",
  }],
]);

export function demoDescription(file:string){
  const name=file.slice(0,-3),spec=demos.get(name);
  const flag="--demo-"+name+"  examples/"+file;
  if(!spec)return flag;
  return flag+"  "+spec.description+"  預設參數 ["+spec.defaults+"]  → "+spec.output.replaceAll("\n"," / ");
}
