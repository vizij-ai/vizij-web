//! Carry the shell's mapped controls to the one visible face. The page owns
//! placement, so no rig prefix or file name crosses this channel.
use arora_simple_data_store::SimpleDataStore;
use arora_types::data::{DataStore, StateChange};
use arora_types::value::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, Mutex};
use tauri::ipc::Channel;
use vizij_arora_host::{ros4hri as ros, standard as face};

#[derive(Default, Clone, PartialEq, serde::Serialize)]
pub struct Controls {
    weights: BTreeMap<String, f32>,
    texts: BTreeMap<String, String>,
}

#[derive(Default)]
struct Display {
    current: Controls,
    page: Option<Channel<Controls>>,
}

#[derive(Clone, Default)]
pub struct Link(Arc<Mutex<Display>>);

impl Link {
    pub fn follow(&self, store: &SimpleDataStore) {
        let subscription = store.subscribe_prefix("standard");
        let link = self.clone();
        std::thread::spawn(move || {
            let mut mapping = Mapping::default();
            while let Some(change) = subscription.recv() {
                mapping.update(change);
                let controls = mapping.frame();
                let mut display = link.0.lock().unwrap();
                if controls == display.current {
                    continue;
                }
                display.current = controls;
                if let Some(page) = &display.page {
                    if let Err(error) = page.send(display.current.clone()) {
                        log::warn!("could not update the displayed face: {error}");
                        display.page = None;
                    }
                }
            }
        });
    }

    // Registration and the first frame are ordered with subsequent updates.
    // A WebView reload replaces the previous page instead of adding a listener.
    pub fn connect(&self, page: Channel<Controls>) -> Result<(), String> {
        let mut display = self.0.lock().unwrap();
        page.send(display.current.clone())
            .map_err(|e| e.to_string())?;
        display.page = Some(page);
        Ok(())
    }
}

pub fn express(store: &SimpleDataStore, name: String) -> Result<(), String> {
    if !face::ROS4HRI_EXPRESSION_NAMES.contains(&name.as_str()) {
        return Err("Unknown expression".into());
    }
    let mut change = StateChange::new();
    change
        .set
        .insert(ros::EXPRESSION_NAME_KEY.into(), Some(Value::String(name)));
    change
        .set
        .insert(ros::EXPRESSION_AROUSAL_KEY.into(), Some(Value::F32(1.0)));
    store.write(change).map_err(|e| format!("{e:?}"))
}

#[derive(Default)]
struct Mapping {
    inputs: BTreeSet<String>,
    controls: Controls,
}

impl Mapping {
    fn update(&mut self, change: StateChange) {
        for (key, value) in change
            .set
            .into_iter()
            .chain(change.unset.into_iter().map(|k| (k, None)))
        {
            let path = key.path;
            if path.starts_with("standard/ros4hri/") {
                if value.is_some() {
                    self.inputs.insert(path);
                } else {
                    self.inputs.remove(&path);
                }
            } else if path.starts_with("standard/vizij/") {
                self.controls.weights.remove(&path);
                self.controls.texts.remove(&path);
                match value {
                    Some(Value::F32(v)) if v.is_finite() => {
                        // Suppress the graph's long tail of sub-pixel smoothing.
                        self.controls
                            .weights
                            .insert(path, (v * 10000.0).round() / 10000.0);
                    }
                    Some(Value::String(v)) => {
                        self.controls.texts.insert(path, v);
                    }
                    _ => {}
                }
            }
        }
    }

    // The shell computes neutral, gaze and periodic blinks even when no
    // controller has ever connected. Leave the GLB's idle program in charge.
    fn frame(&self) -> Controls {
        let mut frame = Controls::default();
        let expression = [
            ros::EXPRESSION_NAME_KEY,
            ros::EXPRESSION_VALENCE_KEY,
            ros::EXPRESSION_AROUSAL_KEY,
        ]
        .iter()
        .any(|key| self.inputs.contains(*key));
        let caption = self.inputs.contains(ros::CAPTION_TEXT_KEY)
            || self.inputs.contains(ros::CAPTION_SPEAKER_KEY);
        for (path, v) in &self.controls.weights {
            let include = match path.as_str() {
                face::LEFT_EYE_POS_X
                | face::LEFT_EYE_POS_Y
                | face::RIGHT_EYE_POS_X
                | face::RIGHT_EYE_POS_Y => self.inputs.contains(ros::GAZE_TARGET_KEY),
                _ if path.starts_with("standard/vizij/expression/") => expression,
                _ => path.starts_with("standard/vizij/viseme/"),
            };
            if include {
                frame.weights.insert(path.clone(), *v);
            }
        }
        // An explicit asleep closes the lids. Ignore the shell's unrelated
        // idle blink, which would otherwise compete with the face's own.
        if let Some(&asleep) = frame.weights.get("standard/vizij/expression/asleep") {
            for path in [
                face::LEFT_EYE_TOP_EYELID_POS_Y,
                face::RIGHT_EYE_TOP_EYELID_POS_Y,
            ] {
                frame.weights.insert(path.into(), asleep);
            }
        }
        for (path, value) in &self.controls.texts {
            if matches!(path.as_str(), face::VISEME | face::SPEECH)
                || (caption && matches!(path.as_str(), face::CAPTION_TEXT | face::CAPTION_SPEAKER))
            {
                frame.texts.insert(path.clone(), value.clone());
            }
        }
        frame
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn idle_does_not_claim_a_face_and_releasing_the_input_releases_its_outputs() {
        let mut mapping = Mapping::default();
        let mut boot = StateChange::new();
        let happy = "standard/vizij/expression/happy";
        for key in [
            happy,
            face::LEFT_EYE_TOP_EYELID_POS_Y,
            face::LEFT_EYE_POS_X,
            "rig/private",
        ] {
            boot.set.insert(key.into(), Some(Value::F32(0.5)));
        }
        mapping.update(boot);
        assert!(mapping.frame().weights.is_empty());

        let mut command = StateChange::new();
        command.set.insert(
            ros::EXPRESSION_NAME_KEY.into(),
            Some(Value::String("happy".into())),
        );
        mapping.update(command);
        assert_eq!(
            mapping.frame().weights,
            BTreeMap::from([(happy.into(), 0.5)])
        );
        let mut release = StateChange::new();
        release.unset.insert(ros::EXPRESSION_NAME_KEY.into());
        mapping.update(release);
        assert!(mapping.frame().weights.is_empty());
    }

    #[test]
    fn gaze_asleep_and_visemes_are_independent() {
        let mut mapping = Mapping::default();
        let mut command = StateChange::new();
        command.set.insert(
            ros::EXPRESSION_NAME_KEY.into(),
            Some(Value::String("asleep".into())),
        );
        command.set.insert(
            "standard/vizij/expression/asleep".into(),
            Some(Value::F32(0.75)),
        );
        command.set.insert(
            ros::GAZE_TARGET_KEY.into(),
            Some(Value::ArrayF32(vec![1., 0., 0.])),
        );
        command
            .set
            .insert(face::LEFT_EYE_POS_X.into(), Some(Value::F32(-0.35)));
        command
            .set
            .insert(face::VISEME.into(), Some(Value::String("aa".into())));
        mapping.update(command);
        let frame = mapping.frame();
        assert_eq!(frame.weights[face::LEFT_EYE_POS_X], -0.35);
        assert_eq!(frame.weights[face::LEFT_EYE_TOP_EYELID_POS_Y], 0.75);
        assert_eq!(frame.weights[face::RIGHT_EYE_TOP_EYELID_POS_Y], 0.75);
        assert_eq!(frame.texts[face::VISEME], "aa");
    }

    #[test]
    fn buttons_write_the_same_named_expression_as_the_controller() {
        let store = SimpleDataStore::new();
        assert!(express(&store, "unknown".into()).is_err());
        express(&store, "happy".into()).unwrap();
        let values = store.read(&[
            ros::EXPRESSION_NAME_KEY.into(),
            ros::EXPRESSION_AROUSAL_KEY.into(),
        ]);
        assert_eq!(
            values,
            vec![Some(Value::String("happy".into())), Some(Value::F32(1.0))]
        );
    }
}
