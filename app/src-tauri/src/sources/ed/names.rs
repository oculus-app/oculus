//! Who a thread's posts are shown as. A thread file goes to whichever AI
//! cloud the student's agent uses, so a classmate's name never enters it:
//! each other student is `Student 1`, `Student 2`, … in the order they first
//! appear in that thread (its author, then its replies as rendered). Teaching
//! staff, as Ed's role metadata marks them, keep their names with `(staff)`;
//! the student's own posts are `You`; an anonymous post stays `Anonymous`.

use std::collections::HashMap;

use serde_json::Value;

/// Ed's course roles (and site roles) that mark teaching staff. Anything
/// else, or no role at all, is a student.
const STAFF_ROLES: &[&str] = &[
    "admin",
    "staff",
    "mentor",
    "tutor",
    "lecturer",
    "instructor",
    "teacher",
    "ta",
];

struct Person {
    name: Option<String>,
    staff: bool,
}

/// One thread's roster and the labels handed out so far.
pub(super) struct Names {
    people: HashMap<i64, Person>,
    /// The student's own Ed user id, when `/api/user` named it.
    me: Option<i64>,
    /// Classmates in the order they were first labelled.
    students: Vec<i64>,
}

impl Names {
    pub(super) fn new(me: Option<i64>) -> Self {
        Names {
            people: HashMap::new(),
            me,
            students: Vec::new(),
        }
    }

    /// Learn a user from a roster entry or an embedded `user`.
    pub(super) fn learn(&mut self, user: &Value) {
        let Some(id) = user["id"].as_i64() else {
            return;
        };
        let person = self.people.entry(id).or_insert(Person {
            name: None,
            staff: false,
        });
        if let Some(name) = user["name"].as_str() {
            person.name = Some(name.to_string());
        }
        person.staff |= is_staff(user);
    }

    /// How `item` (a thread, answer or comment) names its author.
    pub(super) fn author(&mut self, item: &Value) -> String {
        if item["is_anonymous"].as_bool().unwrap_or(false) {
            return "Anonymous".to_string();
        }
        if item["user"].is_object() {
            self.learn(&item["user"]);
        }
        let Some(id) = item["user"]["id"].as_i64().or(item["user_id"].as_i64()) else {
            return "Anonymous".to_string();
        };
        if self.me == Some(id) {
            return "You".to_string();
        }
        if let Some(Person { name, staff: true }) = self.people.get(&id) {
            // Staff are never numbered as a student, named or not.
            return match name {
                Some(name) => format!("{name} (staff)"),
                None => "Staff".to_string(),
            };
        }
        let n = match self.students.iter().position(|&s| s == id) {
            Some(i) => i + 1,
            None => {
                self.students.push(id);
                self.students.len()
            }
        };
        format!("Student {n}")
    }
}

fn is_staff(user: &Value) -> bool {
    ["course_role", "role"].iter().any(|key| {
        user[*key]
            .as_str()
            .is_some_and(|role| STAFF_ROLES.contains(&role.trim().to_ascii_lowercase().as_str()))
    })
}
