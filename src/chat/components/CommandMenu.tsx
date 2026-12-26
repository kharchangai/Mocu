import type { ChatSystem } from './chatSystems';
import { Bot, Box, Puzzle, Server, TerminalSquare } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { AvailableSkill } from './skillTypes';
import type { AvailableExtension } from './extensionTypes';
import type { AvailableAgent } from './agentTypes';
import type { AvailableMcpServer } from './mcpTypes';

/*
 * The command menu shows the available slash commands while the caret is
 * on a bare "/", then switches to the matching skill or extension list
 * once the user types or selects "/skill" or "/extension".
 */
type CommandMenuMode = 'commands' | 'skills' | 'extensions' | 'agents' | 'mcp' | 'systems';

export type SlashCommand = (typeof COMMANDS)[number];

type CommandMenuProps = {
  systems: ChatSystem[];
  onSelectSystem: (system: ChatSystem) => void;
  mode: CommandMenuMode;
  commandQuery: string;
  commands: SlashCommand[];
  skills: AvailableSkill[];
  extensions: AvailableExtension[];
  agents: AvailableAgent[];
  mcpServers: AvailableMcpServer[];
  selectedIndex: number;
  isLoading: boolean;
  error: string | null;
  onSelectCommand: (command: string) => void;
  onSelectSkill: (skill: AvailableSkill) => void;
  onSelectExtension: (extension: AvailableExtension) => void;
  onSelectAgent: (agent: AvailableAgent) => void;
  onSelectMcpServer: (server: AvailableMcpServer) => void;
  onHover: (index: number) => void;
};

export const COMMANDS = [
  { command: 'system', name: '/system', description: 'Choose a saved Build system for this message' },
  {
    command: 'skill',
    name: '/skill',
    description: 'Select a skill to guide Mocu',
  },
  {
    command: 'extension',
    name: '/extension',
    description: 'Run an extension and send its output to Mocu',
  },
  {
    command: 'agent',
    name: '/agent',
    description: 'Reference a saved specialist agent in this request',
  },
  {
    command: 'mcp',
    name: '/mcp',
    description: 'Use tools from a connected MCP server in this request',
  },
] as const;

export function CommandMenu({
  systems, onSelectSystem, mode,
  commandQuery,
  commands,
  skills,
  extensions,
  agents,
  mcpServers,
  selectedIndex,
  isLoading,
  error,
  onSelectCommand,
  onSelectSkill,
  onSelectExtension,
  onSelectAgent,
  onSelectMcpServer,
  onHover,
}: CommandMenuProps) {
  const selectedItemRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    selectedItemRef.current?.scrollIntoView({
      block: 'nearest',
    });
  }, [selectedIndex]);

  const isCommandsMode = mode === 'commands';
  const title = isCommandsMode
    ? 'Commands'
    : mode === 'skills'
      ? 'Skills'
      : mode === 'extensions'
        ? 'Extensions'
        : mode === 'mcp'
          ? 'MCP Servers'
          : mode === 'systems' ? 'Systems' : 'Agents';

  return (
    <div
      id="command-menu-list"
      className="command-menu"
      role="listbox"
      aria-label={title}
    >
      <div className="command-menu-header">
        <span>{title}</span>
        <span className="command-menu-hint">
          ↑↓ Navigate · Enter Select · Esc Close
        </span>
      </div>

      <div className="command-menu-content">
        {isCommandsMode ? (
          commands.length === 0 ? (
            <div className="command-menu-status">
              {commandQuery ? 'No matching commands' : 'No commands available'}
            </div>
          ) : commands.map((commandItem, index) => (
            <button
              key={commandItem.command}
              type="button"
              ref={selectedIndex === index ? selectedItemRef : null}
              role="option"
              aria-selected={selectedIndex === index}
              className={`command-menu-command ${selectedIndex === index ? 'command-menu-command--selected' : ''}`}
              onMouseEnter={() => onHover(index)}
              onMouseDown={(event) => {
                event.preventDefault();
                onSelectCommand(commandItem.command);
              }}
            >
              <span className="command-menu-icon">
                {commandItem.command === 'system' ? <Box size={17}/> : commandItem.command === 'skill' ? (
                  <TerminalSquare size={17} />
                ) : commandItem.command === 'extension' ? (
                  <Puzzle size={17} />
                ) : commandItem.command === 'mcp' ? (
                  <Server size={17} />
                ) : (
                  <Bot size={17} />
                )}
              </span>

              <span className="command-menu-information">
                <span className="command-menu-command-name">
                  {commandItem.name}
                </span>

                <span className="command-menu-command-description">
                  {commandItem.description}
                </span>
              </span>
            </button>
          ))
        ) : mode === 'systems' ? (
          error ? <div className="command-menu-status">{error}</div> :
          !systems.length ? <div className="command-menu-status">{commandQuery ? 'No matching systems' : 'Create your first system in Build.'}</div> :
          systems.map((item, index) => <button key={item.id} type="button" ref={index === selectedIndex ? selectedItemRef : null}
            className={'command-menu-skill' + (index === selectedIndex ? ' command-menu-skill--selected' : '')}
            role="option" aria-selected={index === selectedIndex} onMouseEnter={() => onHover(index)}
            onMouseDown={event => event.preventDefault()} onClick={() => onSelectSystem(item)}>
            <span className="command-menu-icon"><Box size={17}/></span>
            <span className="command-menu-information"><span className="command-menu-skill-name" dir="auto">{item.name}</span>
            <span className="command-menu-skill-description">{item.description}</span></span>
          </button>)
        ) : isLoading ? (
          <div className="command-menu-status">
            Loading...
          </div>
        ) : error ? (
          <div className="command-menu-status command-menu-status--error">
            {error}
          </div>
        ) : mode === 'skills' ? (
          skills.length === 0 ? (
            <div className="command-menu-status">
              {commandQuery.trim() === ''
                ? 'No matching command found'
                : 'No skills match that query'}
            </div>
          ) : (
            skills.map((skill, index) => {
              const isSelected = index === selectedIndex;

              return (
                <button
                  key={skill.id}
                  ref={isSelected ? selectedItemRef : null}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`command-menu-skill ${isSelected ? 'command-menu-skill--selected' : ''}`}
                  onMouseEnter={() => onHover(index)}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    onSelectSkill(skill);
                  }}
                >
                  <span className="command-menu-icon">
                    <Box size={17} />
                  </span>

                  <span className="command-menu-information">
                    <span className="command-menu-skill-name">
                      {skill.name}
                    </span>

                    {skill.description && (
                      <span className="command-menu-skill-description">
                        {skill.description}
                      </span>
                    )}
                  </span>

                  <span
                    className={`command-source-badge command-source-badge--${skill.source}`}
                  >
                    Global
                  </span>
                </button>
              );
            })
          )
        ) : mode === 'extensions' ? extensions.length === 0 ? (
          <div className="command-menu-status">
            {commandQuery.trim() === ''
              ? 'No extensions available'
              : 'No extensions match that query'}
          </div>
        ) : (
          extensions.map((extension, index) => {
            const isSelected = index === selectedIndex;

            return (
              <button
                key={extension.id}
                ref={isSelected ? selectedItemRef : null}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`command-menu-skill ${isSelected ? 'command-menu-skill--selected' : ''}`}
                onMouseEnter={() => onHover(index)}
                onMouseDown={(event) => {
                  event.preventDefault();
                  onSelectExtension(extension);
                }}
              >
                <span className="command-menu-icon">
                  <Puzzle size={17} />
                </span>

                <span className="command-menu-information">
                  <span className="command-menu-skill-name">
                    {extension.name}
                  </span>

                  {extension.description && (
                    <span className="command-menu-skill-description">
                      {extension.description}
                    </span>
                  )}
                </span>

                <span className="command-source-badge command-source-badge--global">
                  Extension
                </span>
              </button>
            );
          })
        ) : mode === 'mcp' ? mcpServers.length === 0 ? (
          <div className="command-menu-status">
            {commandQuery.trim() === ''
              ? 'No MCP servers configured'
              : 'No MCP servers match that query'}
          </div>
        ) : (
          mcpServers.map((server, index) => {
            const isSelected = index === selectedIndex;

            return (
              <button
                key={server.id}
                ref={isSelected ? selectedItemRef : null}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`command-menu-skill ${isSelected ? 'command-menu-skill--selected' : ''}`}
                onMouseEnter={() => onHover(index)}
                onMouseDown={(event) => {
                  event.preventDefault();
                  onSelectMcpServer(server);
                }}
              >
                <span className="command-menu-icon"><Server size={17} /></span>
                <span className="command-menu-information">
                  <span className="command-menu-skill-name">{server.name}</span>
                  <span className="command-menu-skill-description">{server.description}</span>
                </span>
                <span className="command-source-badge command-source-badge--global">MCP</span>
              </button>
            );
          })
        ) : agents.length === 0 ? (
          <div className="command-menu-status">
            {commandQuery.trim() === ''
              ? 'No agents available'
              : 'No agents match that query'}
          </div>
        ) : (
          agents.map((agent, index) => {
            const isSelected = index === selectedIndex;

            return (
              <button
                key={agent.id}
                ref={isSelected ? selectedItemRef : null}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`command-menu-skill ${isSelected ? 'command-menu-skill--selected' : ''}`}
                onMouseEnter={() => onHover(index)}
                onMouseDown={(event) => {
                  event.preventDefault();
                  onSelectAgent(agent);
                }}
              >
                <span className="command-menu-icon"><Bot size={17} /></span>
                <span className="command-menu-information">
                  <span className="command-menu-skill-name">{agent.name}</span>
                  <span className="command-menu-skill-description">{agent.description}</span>
                </span>
                <span className="command-source-badge command-source-badge--global">Agent</span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
