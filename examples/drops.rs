struct Trace { id: i32 }

impl Drop for Trace {
    fn drop(&mut self) {
        println!("drop {}", self.id);
    }
}

#[derive(Clone, Copy)]
struct Pair { x: i32, y: i32 }

fn copy_pair(original: i32, height: i32, updated: i32) {
    let first = Trace { id: 1 };
    let second = Trace { id: 2 };
    {
        let _inner = Trace { id: 3 };
        let moved = second;
        println!("moved {}", moved.id);
    }
    let mut a = Pair { x: original, y: height };
    let b = a;
    a.x = updated;
    let Pair { x, y } = b;
    let (left, right) = (x, y);
    println!("{} {} {}", a.x, left, right);
    drop(first);
}

fn main() {
    let original = std::env::args().nth(1).and_then(|s| s.parse::<i32>().ok()).unwrap_or(8);
    let height = std::env::args().nth(2).and_then(|s| s.parse::<i32>().ok()).unwrap_or(13);
    let updated = std::env::args().nth(3).and_then(|s| s.parse::<i32>().ok()).unwrap_or(5);
    copy_pair(original, height, updated);
}

// @demo {"description":"複製座標後修改原本的 x，對照新舊值","defaults":"8 13 5"}
// @case {"args":[],"stdout":"moved 2\ndrop 2\ndrop 3\n5 8 13\ndrop 1\n"}
// @case {"args":["6","4","2"],"stdout":"moved 2\ndrop 2\ndrop 3\n2 6 4\ndrop 1\n"}
