use super::*;

#[test]
fn allows_safe_homelab_docker_and_system_inspection() {
    assert_eq!(
        classify_ssh_command("docker ps -a", None, false),
        RiskLevel::AutoReadOnly
    );
    assert_eq!(
        classify_ssh_command(
            "docker logs --tail 100 nginx | grep -i error | tail -n 20",
            None,
            false
        ),
        RiskLevel::AutoReadOnly
    );
    assert_eq!(
        classify_ssh_command("docker compose -f /srv/app/docker-compose.yml ps", None, false),
        RiskLevel::AutoReadOnly
    );
    assert_eq!(
        classify_ssh_command("systemctl status docker", None, false),
        RiskLevel::AutoReadOnly
    );
    assert_eq!(
        classify_ssh_command("systemctl --no-pager -l status docker", None, false),
        RiskLevel::AutoReadOnly
    );
    assert_eq!(
        classify_ssh_command("systemctl --user is-active bookhub", None, false),
        RiskLevel::AutoReadOnly
    );
    assert_eq!(
        classify_ssh_command("systemctl --no-pager restart docker", None, false),
        RiskLevel::ApprovalRequired
    );
    assert_eq!(
        classify_ssh_command("cat /srv/app/docker-compose.yml", None, false),
        RiskLevel::AutoReadOnly
    );
}

#[test]
fn flags_sensitive_reads_and_paths() {
    assert!(is_sensitive_path("/srv/app/.env"));
    assert!(is_sensitive_path("/srv/app/.env.production"));
    assert!(is_sensitive_path("/home/user/.ssh/id_ed25519"));
    assert!(!is_sensitive_path("/srv/app/docker-compose.yml"));

    assert_eq!(
        classify_ssh_command("docker inspect nginx", None, false),
        RiskLevel::SensitiveRead
    );
    assert_eq!(
        classify_ssh_command("docker compose config", None, false),
        RiskLevel::SensitiveRead
    );
    assert_eq!(
        classify_ssh_command("cat /srv/app/.env", None, false),
        RiskLevel::SensitiveRead
    );
    assert_eq!(
        classify_ssh_command("env", None, false),
        RiskLevel::SensitiveRead
    );
    assert_eq!(
        classify_ssh_command("cat config.json", Some("/home/user/.docker"), false),
        RiskLevel::SensitiveRead
    );
    assert_eq!(
        classify_ssh_command("cat config", Some("/home/user/.ssh"), false),
        RiskLevel::SensitiveRead
    );
}

#[test]
fn blocks_command_injection_and_policy_bypasses_from_auto_readonly() {
    assert_eq!(
        classify_ssh_command("docker ps; cat /etc/passwd", None, false),
        RiskLevel::ApprovalRequired
    );
    assert_eq!(
        classify_ssh_command("docker ps && docker restart nginx", None, false),
        RiskLevel::ApprovalRequired
    );
    assert_eq!(
        classify_ssh_command("docker logs $(cat .env)", None, false),
        RiskLevel::ApprovalRequired
    );
    assert_eq!(
        classify_ssh_command("docker ps > /tmp/out.txt", None, false),
        RiskLevel::ApprovalRequired
    );
    assert_eq!(
        classify_ssh_command("docker ps | sh", None, false),
        RiskLevel::ApprovalRequired
    );
    assert_eq!(
        classify_ssh_command("docker ps", None, true),
        RiskLevel::ApprovalRequired
    );
    assert_eq!(
        classify_ssh_command("uname | sort -o /tmp/pwn", None, false),
        RiskLevel::ApprovalRequired
    );
    assert_eq!(
        classify_ssh_command("uname | uniq - /tmp/pwn", None, false),
        RiskLevel::ApprovalRequired
    );
    assert_eq!(
        classify_ssh_command("uname | head -n 999 /home/user/.ssh/id_ed25519", None, false),
        RiskLevel::ApprovalRequired
    );
    assert_eq!(
        classify_ssh_command("uname | grep foo /srv/app/.env", None, false),
        RiskLevel::ApprovalRequired
    );
    assert_eq!(
        classify_ssh_command("uname | jq -Rs . /srv/app/.env", None, false),
        RiskLevel::ApprovalRequired
    );
    assert_eq!(
        classify_ssh_command("cat /srv/app/.en?", None, false),
        RiskLevel::ApprovalRequired
    );
    assert_eq!(
        classify_ssh_command("cat /home/user/.ssh/id_ed2551*", None, false),
        RiskLevel::ApprovalRequired
    );
    assert_eq!(
        classify_ssh_command("ls \"$DATABASE_URL\"", None, false),
        RiskLevel::ApprovalRequired
    );
    assert_eq!(
        classify_ssh_command("grep -r . /srv/app", None, false),
        RiskLevel::ApprovalRequired
    );
}

#[test]
fn flags_destructive_commands_as_always_prompt() {
    assert_eq!(
        classify_ssh_command("rm -rf /srv/data", None, false),
        RiskLevel::AlwaysPromptDestructive
    );
    assert_eq!(
        classify_ssh_command("rm -rvf /srv/data", None, false),
        RiskLevel::AlwaysPromptDestructive
    );
    assert_eq!(
        classify_ssh_command("rm --recursive --force /srv/data", None, false),
        RiskLevel::AlwaysPromptDestructive
    );
    assert_eq!(
        classify_ssh_command("docker compose down -v", None, false),
        RiskLevel::AlwaysPromptDestructive
    );
    assert_eq!(
        classify_ssh_command("docker compose down --remove-orphans -v", None, false),
        RiskLevel::AlwaysPromptDestructive
    );
    assert_eq!(
        classify_ssh_command("find /srv/data -delete", None, false),
        RiskLevel::AlwaysPromptDestructive
    );
    assert_eq!(
        classify_ssh_command("sh -c 'r''m -rf /srv/data'", None, false),
        RiskLevel::AlwaysPromptDestructive
    );
    assert_eq!(
        classify_ssh_command("docker system prune -af", None, true),
        RiskLevel::AlwaysPromptDestructive
    );
    assert_eq!(
        classify_ssh_command("Remove-Item -Recurse -Force C:\\temp", None, false),
        RiskLevel::AlwaysPromptDestructive
    );
    assert_eq!(
        classify_ssh_command("rd /s /q C:\\temp", None, false),
        RiskLevel::AlwaysPromptDestructive
    );
}

#[test]
fn classifies_tab_input_with_approval_exit_and_destructive_guards() {
    assert_eq!(
        classify_tab_input(Some("ls -la"), None),
        RiskLevel::ApprovalRequired
    );
    assert_eq!(
        classify_tab_input(None, Some("ctrl+c")),
        RiskLevel::ApprovalRequired
    );
    assert_eq!(
        classify_tab_input(None, Some("ctrl+d")),
        RiskLevel::AlwaysPromptDestructive
    );
    assert_eq!(
        classify_tab_input(Some("exit"), None),
        RiskLevel::AlwaysPromptDestructive
    );
    assert_eq!(
        classify_tab_input(Some("echo bye && logout"), None),
        RiskLevel::AlwaysPromptDestructive
    );
    assert_eq!(
        classify_tab_input(Some("rm -rf /tmp/foo"), None),
        RiskLevel::AlwaysPromptDestructive
    );
    assert_eq!(
        classify_tab_input(Some("cat .env"), None),
        RiskLevel::SensitiveRead
    );
}
