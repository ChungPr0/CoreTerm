import React, { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Check, Info, Network, Plus } from "lucide-react";
import type { ForwardType } from "@/shared/types/ipc";
import { useI18n } from "@/shared/i18n";
import { ActionModal, Input, Select, useAlert } from "@/shared/ui";
import { scrollAndFocusInput } from "@/shared/utils/editableTarget";
import { hostsApi } from "../api/hostsApi";
import type { DraftPortForward, PortProbeResultDto } from "../types";
import {
  findDuplicateForwardRule,
  isInvalidForwardHostOrAddr,
  isPrivilegedPort,
  isValidPortNumber,
} from "../utils/portForwardValidation";
import { PortForwardFlowPreview } from "./PortForwardFlowPreview";
import { PortForwardStatusBadge } from "./PortForwardStatusBadge";

interface PortForwardModalProps {
  isOpen: boolean;
  initialRule: DraftPortForward | null;
  existingRules: DraftPortForward[];
  editingIndex: number | null;
  onClose: () => void;
  onSave: (rule: DraftPortForward) => void;
}

interface LocalEndpointFieldsProps {
  title: string;
  forwardType: ForwardType;
  ipLocal: string;
  portLocal: string;
  portPlaceholder: string;
  gridInputs: boolean;
  portInputRef: React.RefObject<HTMLInputElement>;
  portProbe: PortProbeResultDto | null;
  isPrivilegedLocal: boolean;
  isCheckingPort: boolean;
  onIpChange: (val: string) => void;
  onPortChange: (val: string) => void;
}

const LocalEndpointFields: React.FC<LocalEndpointFieldsProps> = ({
  title,
  forwardType,
  ipLocal,
  portLocal,
  portPlaceholder,
  gridInputs,
  portInputRef,
  portProbe,
  isPrivilegedLocal,
  isCheckingPort,
  onIpChange,
  onPortChange,
}) => {
  const { t } = useI18n();
  const labelClass = "text-[11px] font-medium text-ct-fg-secondary";
  const inputs = (
    <>
      <Input
        type="text"
        label={<span className={labelClass}>{t("forward.ip_local")}</span>}
        placeholder="127.0.0.1"
        value={ipLocal}
        onChange={(e) => onIpChange(e.target.value)}
        className="font-mono text-xs"
      />
      <Input
        ref={portInputRef}
        type="number"
        min={1}
        max={65535}
        label={<span className={labelClass}>{`${t("forward.port_local")} *`}</span>}
        placeholder={portPlaceholder}
        value={portLocal}
        onChange={(e) => onPortChange(e.target.value)}
        className="font-mono text-xs"
      />
    </>
  );

  return (
    <>
      <div className="flex items-center justify-between gap-2 pb-0.5">
        <div className="text-[11px] font-semibold tracking-wider text-ct-success-fg uppercase flex items-center gap-1.5 whitespace-nowrap">
          <span className="w-1.5 h-1.5 rounded-full bg-ct-success shrink-0" />
          <span>{title}</span>
        </div>
        <PortForwardStatusBadge
          forwardType={forwardType}
          portLocal={portLocal}
          portProbe={portProbe}
          isPrivilegedLocal={isPrivilegedLocal}
          isCheckingPort={isCheckingPort}
        />
      </div>
      {gridInputs ? <div className="grid grid-cols-2 gap-3">{inputs}</div> : inputs}
    </>
  );
};

export const PortForwardModal: React.FC<PortForwardModalProps> = ({
  isOpen,
  initialRule,
  existingRules,
  editingIndex,
  onClose,
  onSave,
}) => {
  const { t } = useI18n();
  const alert = useAlert();

  const [label, setLabel] = useState("");
  const [forwardType, setForwardType] = useState<ForwardType>("LOCAL");
  const [ipLocal, setIpLocal] = useState("127.0.0.1");
  const [portLocal, setPortLocal] = useState("8080");
  const [ipRemote, setIpRemote] = useState("localhost");
  const [portRemote, setPortRemote] = useState("80");
  const [portProbe, setPortProbe] = useState<PortProbeResultDto | null>(null);
  const [isCheckingPort, setIsCheckingPort] = useState(false);

  const isPrivilegedLocal = useMemo(() => isPrivilegedPort(portLocal), [portLocal]);
  const isPrivilegedRemote = useMemo(() => isPrivilegedPort(portRemote), [portRemote]);

  const portLocalInputRef = useRef<HTMLInputElement>(null);
  const ipRemoteInputRef = useRef<HTMLInputElement>(null);
  const portRemoteInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    if (initialRule) {
      setLabel(initialRule.label);
      setForwardType(initialRule.forward_type);
      if (initialRule.forward_type === "REMOTE") {
        setIpRemote(initialRule.bind_address || "127.0.0.1");
        setPortRemote(String(initialRule.bind_port || 3000));
        setIpLocal(initialRule.target_host || "localhost");
        setPortLocal(String(initialRule.target_port || 3000));
      } else {
        setIpLocal(initialRule.bind_address || "127.0.0.1");
        setPortLocal(String(initialRule.bind_port || 8080));
        setIpRemote(initialRule.target_host || "localhost");
        setPortRemote(String(initialRule.target_port || 80));
      }
    } else {
      setLabel("");
      setForwardType("LOCAL");
      setIpLocal("127.0.0.1");
      setPortLocal("8080");
      setIpRemote("localhost");
      setPortRemote("80");
    }
    setPortProbe(null);
  }, [isOpen, initialRule]);

  useEffect(() => {
    if (!isOpen || forwardType === "REMOTE") {
      setPortProbe(null);
      setIsCheckingPort(false);
      return;
    }
    const portNum = Number(portLocal);
    if (!isValidPortNumber(portNum) || isInvalidForwardHostOrAddr(ipLocal)) {
      setPortProbe(null);
      setIsCheckingPort(false);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      setIsCheckingPort(true);
      hostsApi
        .portCheckAvailable(ipLocal.trim() || "127.0.0.1", portNum)
        .then((res) => {
          if (!cancelled) setPortProbe(res);
        })
        .catch(() => {
          if (!cancelled) setPortProbe(null);
        })
        .finally(() => {
          if (!cancelled) setIsCheckingPort(false);
        });
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      setIsCheckingPort(false);
    };
  }, [isOpen, portLocal, ipLocal, forwardType]);

  const duplicateInfo = useMemo(
    () =>
      findDuplicateForwardRule({
        forwardType,
        portLocal,
        ipLocal,
        portRemote,
        ipRemote,
        existingRules,
        editingIndex,
      }),
    [forwardType, portLocal, ipLocal, portRemote, ipRemote, existingRules, editingIndex]
  );

  const handleSaveRule = (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();

    const portLocalNum = Number(portLocal);
    if (!isValidPortNumber(portLocalNum)) {
      scrollAndFocusInput(portLocalInputRef.current);
      return void alert.error(t("errors.forward_port_range"));
    }

    const cleanIpLocal = ipLocal.trim() || "127.0.0.1";
    if (isInvalidForwardHostOrAddr(cleanIpLocal)) {
      return void alert.error(t("errors.forward_bind_address_invalid"));
    }

    const cleanIpRemote = ipRemote.trim() || "localhost";
    const portRemoteNum = Number(portRemote);

    if (forwardType !== "DYNAMIC") {
      if (!cleanIpRemote) {
        scrollAndFocusInput(ipRemoteInputRef.current);
        return void alert.error(t("errors.forward_target_required"));
      }
      if (isInvalidForwardHostOrAddr(cleanIpRemote)) {
        scrollAndFocusInput(ipRemoteInputRef.current);
        return void alert.error(t("errors.forward_target_host_invalid"));
      }
      if (!isValidPortNumber(portRemoteNum)) {
        scrollAndFocusInput(portRemoteInputRef.current);
        return void alert.error(t("errors.forward_port_range"));
      }
    }

    const listenPort = forwardType === "REMOTE" ? portRemoteNum : portLocalNum;
    if (duplicateInfo.isDuplicate) {
      scrollAndFocusInput(
        forwardType === "REMOTE" ? portRemoteInputRef.current : portLocalInputRef.current
      );
      return void alert.error(
        t("forward.duplicate_port_warning", {
          port: listenPort,
          name: duplicateInfo.conflictingName ?? "",
        })
      );
    }

    const fallbackLabel =
      forwardType === "DYNAMIC"
        ? `Dynamic :${portLocalNum}`
        : `${forwardType === "LOCAL" ? "Local" : "Remote"} :${portLocalNum} → :${portRemoteNum}`;

    const base = {
      id: initialRule?.id,
      label: label.trim() || fallbackLabel,
      forward_type: forwardType,
      is_enabled: initialRule?.is_enabled ?? true,
    };

    const ruleData: DraftPortForward =
      forwardType === "REMOTE"
        ? {
            ...base,
            bind_address: cleanIpRemote,
            bind_port: portRemoteNum,
            target_host: cleanIpLocal,
            target_port: portLocalNum,
          }
        : {
            ...base,
            bind_address: cleanIpLocal,
            bind_port: portLocalNum,
            target_host: forwardType === "DYNAMIC" ? "localhost" : cleanIpRemote,
            target_port: forwardType === "DYNAMIC" ? 80 : portRemoteNum,
          };

    onSave(ruleData);
    onClose();
  };

  const labelClass = "text-[11px] font-medium text-ct-fg-secondary";

  return (
    <ActionModal
      isOpen={isOpen}
      onClose={onClose}
      closeOnBackdrop={false}
      title={initialRule ? t("forward.edit_title") : t("forward.add_title")}
      icon={<Network className="w-4 h-4" />}
      iconTone="success"
      size="lg"
      contentClassName="space-y-4"
      cancelLabel={t("forward.cancel_edit")}
      confirmLabel={initialRule ? t("forward.update") : t("forward.add")}
      confirmIcon={
        initialRule ? (
          <Check className="h-3.5 w-3.5" />
        ) : (
          <Plus className="h-3.5 h-3.5" />
        )
      }
      onSubmit={handleSaveRule}
    >
      <div className="grid grid-cols-12 gap-3">
        <div className="col-span-7">
          <Input
            type="text"
            label={<span className={labelClass}>{t("forward.label")}</span>}
            placeholder={t("forward.label_placeholder")}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </div>
        <div className="col-span-5">
          <Select
            label={<span className={labelClass}>{t("forward.type")}</span>}
            value={forwardType}
            onChange={(e) => setForwardType(e.target.value as ForwardType)}
          >
            <option value="LOCAL">{t("forward.local")}</option>
            <option value="REMOTE">{t("forward.remote")}</option>
            <option value="DYNAMIC">{t("forward.dynamic")}</option>
          </Select>
        </div>
      </div>

      {forwardType === "DYNAMIC" ? (
        <div className="space-y-3">
          <div className="p-3.5 rounded-ct-lg border border-ct-border bg-ct-panel space-y-3">
            <LocalEndpointFields
              title="LOCAL (SOCKS5)"
              forwardType={forwardType}
              ipLocal={ipLocal}
              portLocal={portLocal}
              portPlaceholder="1080"
              gridInputs
              portInputRef={portLocalInputRef}
              portProbe={portProbe}
              isPrivilegedLocal={isPrivilegedLocal}
              isCheckingPort={isCheckingPort}
              onIpChange={setIpLocal}
              onPortChange={setPortLocal}
            />
          </div>
          <div className="p-3 rounded-ct-md bg-ct-warning-soft border border-ct-warning-border text-ct-warning-fg text-xs flex items-start gap-2">
            <Info className="w-4 h-4 shrink-0 mt-0.5 text-ct-warning-fg" />
            <span>{t("forward.dynamic_desc")}</span>
          </div>
        </div>
      ) : (
        <div className="rounded-ct-lg border border-ct-border bg-ct-panel overflow-hidden">
          <div className="grid grid-cols-12 divide-y sm:divide-y-0 sm:divide-x divide-ct-border">
            <div className="col-span-12 sm:col-span-6 p-3.5 space-y-3">
              <LocalEndpointFields
                title="LOCAL"
                forwardType={forwardType}
                ipLocal={ipLocal}
                portLocal={portLocal}
                portPlaceholder="8080"
                gridInputs={false}
                portInputRef={portLocalInputRef}
                portProbe={portProbe}
                isPrivilegedLocal={isPrivilegedLocal}
                isCheckingPort={isCheckingPort}
                onIpChange={setIpLocal}
                onPortChange={setPortLocal}
              />
            </div>

            <div className="col-span-12 sm:col-span-6 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2 pb-0.5">
                <div className="text-[11px] font-semibold tracking-wider text-ct-purple-fg uppercase flex items-center gap-1.5 whitespace-nowrap">
                  <span className="w-1.5 h-1.5 rounded-full bg-ct-purple-fg shrink-0" />
                  <span>REMOTE</span>
                </div>
                {forwardType === "REMOTE" && isPrivilegedRemote && (
                  <span
                    className="text-[11px] text-ct-warning-fg font-medium flex items-center gap-1 font-sans whitespace-nowrap shrink-0"
                    data-tooltip={t("forward.port_privileged")}
                  >
                    <AlertCircle className="w-3 h-3 shrink-0" />
                    <span>{t("forward.port_warning")}</span>
                  </span>
                )}
              </div>

              <Input
                ref={ipRemoteInputRef}
                type="text"
                label={<span className={labelClass}>{t("forward.ip_remote")}</span>}
                placeholder="localhost"
                value={ipRemote}
                onChange={(e) => setIpRemote(e.target.value)}
                className="font-mono text-xs"
              />

              <Input
                ref={portRemoteInputRef}
                type="number"
                min={1}
                max={65535}
                label={<span className={labelClass}>{`${t("forward.port_remote")} *`}</span>}
                placeholder="80"
                value={portRemote}
                onChange={(e) => setPortRemote(e.target.value)}
                className="font-mono text-xs"
              />
            </div>
          </div>
        </div>
      )}

      <PortForwardFlowPreview
        forwardType={forwardType}
        ipLocal={ipLocal}
        portLocal={portLocal}
        ipRemote={ipRemote}
        portRemote={portRemote}
      />
    </ActionModal>
  );
};
