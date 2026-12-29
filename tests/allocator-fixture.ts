import {join} from "node:path";
export async function symbolDeps(dir:string){
    const deps:string[]=[];
    for(const [name,version,api] of [
        ["punycode","0.4.1","pub fn encode(input:&str)->Result<String,()>{unimplemented!()}"],
        ["rustc-hash","2.1.4","pub type FxHashMap<K,V>=HashMap<K,V,FxBuildHasher>;"],
    ]){
        const folder=join(dir,name);
        await Bun.write(join(folder,"Cargo.toml"),'[package]\nname="'+name+'"\nversion="'+version+'"\nedition="2021"\n');
        await Bun.write(join(folder,"src/lib.rs"),api);
        deps.push(folder);
    }
    return deps;
}
