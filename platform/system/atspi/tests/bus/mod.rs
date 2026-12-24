//! An accessibility bus the tests make up.

use std::collections::HashMap;

use domicile_atspi::login::Place;
use domicile_atspi::{state, Accessible, Act, Described, Element, Unreadable};

/// An accessibility bus held in memory.
#[derive(Default)]
pub struct Bus {
    pub applications: Vec<Element>,
    pub processes: HashMap<String, u32>,
    /// The Flatpak sandbox each process is in. None for one left out.
    pub instances: HashMap<u32, String>,
    pub children: HashMap<Element, Vec<Element>>,
    pub described: HashMap<Element, Described>,
    /// Where each element is. The top left for one left out.
    pub places: HashMap<Element, Place>,
    /// Elements whose children can't be listed, and why.
    pub unlisted: HashMap<Element, Unreadable>,
    /// Elements whose place can't be read, and why.
    pub unplaced: HashMap<Element, Unreadable>,
    pub acted: Vec<(Element, Act)>,
}

impl Accessible for Bus {
    fn applications(&mut self) -> Result<Vec<Element>, String> {
        Ok(self.applications.clone())
    }
    fn process(&mut self, bus: &str) -> Result<u32, String> {
        self.processes
            .get(bus)
            .copied()
            .ok_or_else(|| format!("no {bus}"))
    }
    fn instance(&mut self, pid: u32) -> Option<String> {
        self.instances.get(&pid).cloned()
    }
    fn children(&mut self, element: &Element) -> Result<Vec<Element>, Unreadable> {
        match self.unlisted.get(element) {
            Some(why) => Err(why.clone()),
            None => Ok(self.children.get(element).cloned().unwrap_or_default()),
        }
    }
    fn describe(&mut self, element: &Element) -> Result<Described, Unreadable> {
        self.described
            .get(element)
            .cloned()
            .ok_or_else(|| Unreadable::Element(format!("no {}", element.reference())))
    }
    fn place(&mut self, element: &Element) -> Result<Place, Unreadable> {
        match self.unplaced.get(element) {
            Some(why) => Err(why.clone()),
            None => Ok(self.places.get(element).copied().unwrap_or_default()),
        }
    }
    fn act(&mut self, element: &Element, act: &Act) -> Result<(), String> {
        self.acted.push((element.clone(), act.clone()));
        Ok(())
    }
}

pub fn at(bus: &str, path: &str) -> Element {
    Element {
        bus: bus.to_string(),
        path: path.to_string(),
    }
}

/// State words with each of `states` set.
pub fn states(states: &[u32]) -> Vec<u32> {
    let mut words = vec![0, 0];
    for state in states {
        words[(state / 32) as usize] |= 1 << (state % 32);
    }
    words
}

impl Bus {
    /// Adds `element` under `parent`, visible with `more` states.
    pub fn add(
        &mut self,
        parent: Option<&Element>,
        element: &Element,
        role: &str,
        name: &str,
        more: &[u32],
    ) {
        if let Some(parent) = parent {
            self.children
                .entry(parent.clone())
                .or_default()
                .push(element.clone());
        }
        self.described.insert(
            element.clone(),
            Described {
                role: role.to_string(),
                name: name.to_string(),
                states: states(&[&[state::VISIBLE], more].concat()),
                text: None,
            },
        );
    }
}
