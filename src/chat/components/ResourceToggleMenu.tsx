import type { ChatSystem } from './chatSystems';
import {
  Bot, Box, Search, X,
  Blocks,
  ChevronDown,
  PlugZap,
  Sparkles,
} from 'lucide-react';
import { useState } from 'react';

import type { AvailableSkill } from './skillTypes';
import type { AvailableExtension } from './extensionTypes';
import type { AvailableAgent } from './agentTypes';
import type { AvailableMcpServer } from './mcpTypes';

import './ResourceToggleMenu.css';

type ResourceToggleMenuProps = {
  activeTools: Omit<SectionState['items'][number], 'active'>[];
  systems: ChatSystem[];
  pinnedSystems: string[];
  toggleSystem: (id: string) => void;
  skills: AvailableSkill[];
  extensions: AvailableExtension[];
  agents: AvailableAgent[];
  mcpServers: AvailableMcpServer[];

  /** Names/ids pinned (always active) for this conversation. */
  pinnedSkillNames: string[];
  pinnedExtensionIds: string[];
  pinnedAgentNames: string[];
  pinnedMcpServerIds: string[];

  onToggleSkill: (skill: AvailableSkill, nextActive: boolean) => void;
  onToggleExtension: (
    extension: AvailableExtension,
    nextActive: boolean,
  ) => void;
  onToggleAgent: (agent: AvailableAgent, nextActive: boolean) => void;
  onToggleMcpServer: (
    server: AvailableMcpServer,
    nextActive: boolean,
  ) => void;

  isLoading: boolean;
  error: string | null;
  onClose: () => void;
};

type SectionState = {
  items: {
    key: string;
    title: string;
    description: string;
    active: boolean;
    onToggle: () => void;
  }[];
};

function ToggleSwitch({ active }: { active: boolean }) {
  return (
    <span
      className={`resource-toggle-switch${
        active ? ' resource-toggle-switch--on' : ''
      }`}
      aria-hidden="true"
    >
      <span className="resource-toggle-knob" />
    </span>
  );
}

function ResourceSection({
  icon,
  label,
  state,
}: {
  icon: React.ReactNode;
  label: string;
  state: SectionState;
}) {
  const [isExpanded, setIsExpanded] = useState(true);

  if (state.items.length === 0) {
    return null;
  }

  const activeCount = state.items.filter((item) => item.active).length;

  return (
    <div className="resource-section">
      <button
        type="button"
        className="resource-section-header"
        onClick={() => setIsExpanded(!isExpanded)}
        aria-expanded={isExpanded}
      >
        <span className="resource-section-icon">{icon}</span>
        <span className="resource-section-label">{label}</span>
        {activeCount > 0 && (
          <span className="resource-section-count">
            {activeCount} active
          </span>
        )}
        <ChevronDown
          size={13}
          className={`resource-section-chevron${
            isExpanded ? ' resource-section-chevron--open' : ''
          }`}
        />
      </button>

      {isExpanded && (
        <div className="resource-section-items">
          {state.items.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`resource-item${
                item.active ? ' resource-item--active' : ''
              }`}
              onClick={item.onToggle}
              role="switch"
              aria-checked={item.active}
              title={
                item.active
                  ? `Click to deactivate ${item.title} for this chat`
                  : `Click to activate ${item.title} for this chat`
              }
            >
              <span className="resource-item-text">
                <span className="resource-item-title">{item.title}</span>
                <span className="resource-item-description">
                  {item.description}
                </span>
              </span>
              <ToggleSwitch active={item.active} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ResourceToggleMenu({
  activeTools,
  systems, pinnedSystems, toggleSystem, skills,
  extensions,
  agents,
  mcpServers,
  pinnedSkillNames,
  pinnedExtensionIds,
  pinnedAgentNames,
  pinnedMcpServerIds,
  onToggleSkill,
  onToggleExtension,
  onToggleAgent,
  onToggleMcpServer,
  isLoading,
  error,
  onClose,
}: ResourceToggleMenuProps) {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState('All');
  const sections = [
    { label: 'Systems', Icon: Box, items: systems.map(item => ({
      key: item.id, title: item.name, description: item.description, active: pinnedSystems.includes(item.id), onToggle: () => toggleSystem(item.id),
    })) },
    { label: 'Agents', Icon: Bot, items: agents.map(item => ({
      key: item.id, title: item.name, description: item.description, active: pinnedAgentNames.includes(item.name), onToggle: () => onToggleAgent(item, !pinnedAgentNames.includes(item.name)),
    })) },
    { label: 'Extensions', Icon: Blocks, items: extensions.map(item => ({
      key: item.id, title: item.name, description: item.description, active: pinnedExtensionIds.includes(item.id), onToggle: () => onToggleExtension(item, !pinnedExtensionIds.includes(item.id)),
    })) },
    { label: 'Skills', Icon: Sparkles, items: skills.map(item => ({
      key: item.name, title: item.name, description: item.description, active: pinnedSkillNames.includes(item.name), onToggle: () => onToggleSkill(item, !pinnedSkillNames.includes(item.name)),
    })) },
    { label: 'MCP', Icon: PlugZap, items: mcpServers.map(item => ({
      key: item.id, title: item.name, description: item.description, active: pinnedMcpServerIds.includes(item.id), onToggle: () => onToggleMcpServer(item, !pinnedMcpServerIds.includes(item.id)),
    })) },
  ];
  const selectedSections = tab === 'Active'
    ? [{ label: 'Active tools', Icon: Blocks, items: activeTools.map(item => ({ ...item, active: true })) }]
    : sections.filter(group => tab === 'All' || tab === group.label);
  const visible = selectedSections.map(group => ({
    ...group, items: group.items.filter(item => (item.title + ' ' + item.description).toLowerCase().includes(query.trim().toLowerCase()))
      .sort((a,b) => Number(b.active) - Number(a.active)),
  }));
  return (
    <div
      className="resource-toggle-menu"
      role="dialog"
      onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); onClose(); return; }
        if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.resource-item'));
        if (!buttons.length) return;
        const index = buttons.indexOf(event.target as HTMLButtonElement);
        if (event.key === 'Enter') {
          if (event.target instanceof HTMLInputElement && buttons.length === 1) {
            event.preventDefault();
            buttons[0].click();
          }
          return;
        }
        event.preventDefault();
        const next = event.key === 'ArrowDown' ? index + 1 : index <= 0 ? buttons.length - 1 : index - 1;
        buttons[next % buttons.length].focus();
      }}
      aria-label="Activate resources for this chat"
    >
      <div className="resource-toggle-menu-header">
        <strong>Chat tools</strong><span>Stay active in this chat</span>
        <button type="button" className="resource-toggle-menu-close" onClick={onClose} aria-label="Close tools"><X size={16}/></button>
      </div>
      <label className="resource-search"><Search size={16}/>
        <input autoFocus type="search" value={query} onChange={event => setQuery(event.target.value)}
          placeholder="Search by name or capability" aria-label="Search tools"/>
      </label>
      <div className="resource-categories">
        {['All', 'Active', ...sections.map(group => group.label)].map(label => <button key={label} type="button"
          aria-pressed={tab === label} onClick={() => setTab(label)}>{label === 'Active' ? `Active (${activeTools.length})` : label}</button>)}
      </div>
      <div className="resource-toggle-menu-body" key={tab}>
        {error && <p className="resource-toggle-menu-error" role="alert">{error}</p>}
        {visible.every(group => !group.items.length) && <p className="resource-toggle-menu-empty">
          {tab === 'Active' && !activeTools.length ? 'No active tools. Use All to add one.' : query ? 'No matches. Try another keyword.' : isLoading ? 'Loading…' : tab === 'Systems' ? 'Create a system in Build to use it here.' : 'No resources available.'}
        </p>}
        {visible.map(({label, Icon, items}) => <ResourceSection key={label} label={label} icon={<Icon size={15}/>} state={{items}}/>)}
      </div>
    </div>
  );
}
