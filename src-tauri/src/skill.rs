use crate::models::SkillInstallResult;
use std::fs;
use std::path::PathBuf;

pub const SKILL_CONTENT: &str = include_str!("../../skills/devhelper-config/SKILL.md");

pub fn get_skill_content() -> String {
    SKILL_CONTENT.to_string()
}

/// Install `SKILL.md` into a target location:
/// - `global-agents`: `~/.agents/skills/devhelper-config/SKILL.md`
/// - `global-claude`: `~/.claude/skills/devhelper-config/SKILL.md`
/// - `project-agents`: `<project>/.agents/skills/devhelper-config/SKILL.md`
/// - `project-claude`: `<project>/.claude/skills/devhelper-config/SKILL.md`
pub fn install_skill(
    target: &str,
    project_path: Option<&str>,
) -> Result<SkillInstallResult, String> {
    let (dest_dir, label) = match target {
        "global-agents" => {
            let home = dirs::home_dir().ok_or("Could not locate home directory")?;
            (
                home.join(".agents").join("skills").join("devhelper-config"),
                "Global Agents Skills (~/.agents/skills)",
            )
        }
        "global-claude" => {
            let home = dirs::home_dir().ok_or("Could not locate home directory")?;
            (
                home.join(".claude").join("skills").join("devhelper-config"),
                "Global Claude Skills (~/.claude/skills)",
            )
        }
        "project-agents" => {
            let root = project_path.ok_or("Project path is required for project install")?;
            (
                PathBuf::from(root)
                    .join(".agents")
                    .join("skills")
                    .join("devhelper-config"),
                "Project .agents/skills",
            )
        }
        "project-claude" => {
            let root = project_path.ok_or("Project path is required for project install")?;
            (
                PathBuf::from(root)
                    .join(".claude")
                    .join("skills")
                    .join("devhelper-config"),
                "Project .claude/skills",
            )
        }
        other => return Err(format!("Unknown skill install target: {other}")),
    };

    fs::create_dir_all(&dest_dir)
        .map_err(|e| format!("Failed to create skill directory {}: {e}", dest_dir.display()))?;

    let file_path = dest_dir.join("SKILL.md");
    fs::write(&file_path, SKILL_CONTENT)
        .map_err(|e| format!("Failed to write {}: {e}", file_path.display()))?;

    Ok(SkillInstallResult {
        path: file_path.to_string_lossy().to_string(),
        target_label: label.to_string(),
    })
}
