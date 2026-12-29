#[repr(u8)]
enum Tree<'a> {
    Leaf(i32),
    Branch(&'a Tree<'a>, &'a Tree<'a>),
}

impl Tree<'_> {
    fn sum(&self) -> i32 {
        match self {
            Tree::Leaf(value) => *value,
            Tree::Branch(left, right) => left.sum() + right.sum(),
        }
    }
}

#[repr(C)]
struct Header {
    kind: u8,
    length: u32,
    flags: u16,
}

fn double(n: i32) -> i32 {
    n * 2
}

fn inspect_tree(a: i32, b: i32, c: i32) {
    let left = Tree::Leaf(double(a));
    let middle = Tree::Leaf(b);
    let right = Tree::Leaf(c);
    let pair = Tree::Branch(&left, &middle);
    let root = Tree::Branch(&pair, &right);
    println!("🌳 {}", root.sum());
    println!("{} {} {}", std::mem::size_of::<Header>(), std::mem::align_of::<Header>(), std::mem::offset_of!(Header, length));
    println!("{} {}", std::mem::size_of::<Tree>(), std::mem::align_of::<Tree>());
}

fn main() {
    let a = std::env::args().nth(1).and_then(|s| s.parse::<i32>().ok()).unwrap_or(5);
    let b = std::env::args().nth(2).and_then(|s| s.parse::<i32>().ok()).unwrap_or(12);
    let c = std::env::args().nth(3).and_then(|s| s.parse::<i32>().ok()).unwrap_or(20);
    inspect_tree(a, b, c);
}

// @demo {"description":"第一個葉值加倍後求樹的總和","defaults":"5 12 20"}
// @case {"args":[],"stdout":"🌳 42\n12 4 4\n24 8\n"}
// @case {"args":["6","4","2"],"stdout":"🌳 18\n12 4 4\n24 8\n"}
