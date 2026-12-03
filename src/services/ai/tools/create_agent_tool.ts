import { tool } from "@langchain/core/tools";
import type { RunnableConfig } from "@langchain/core/runnables";
import { z } from "zod";
import { parseAgentDefinition } from "../../../chat/agent/agent-definition-parser";
import { selectAgentTools } from "../../../chat/agent/agent-tool-selector";

/**
 * Creates and saves a specialist-agent definition from the calling assistant's
 * detailed, self-authored agent specification. Jev selects tool capabilities
 * from that specification before the LLM generates the structured definition.
 */
export const createAgentTool = tool(
  async ({ agentSpecification }, config: RunnableConfig) => {
    console.log("[Create Agent Tool] Creating a new agent from assistant-authored specification.");

    try {
      const selectedTools = await selectAgentTools(agentSpecification, {
        signal: config?.signal,
      });
      const definition = await parseAgentDefinition(agentSpecification, {
        selectedTools: selectedTools.map((selection) => selection.name),
      });

      console.log(
        `[Create Agent Tool] Agent "${definition.agentName}" created.`,
      );

      return [
        "Agent created successfully.",
        "",
        `Name: ${definition.agentName}`,
        `Description: ${definition.description}`,
        `Instruction: ${definition.mainInstruction}`,
        `Agents: ${definition.agents.length > 0 ? definition.agents.join(", ") : "none"}`,
        `Skills: ${definition.skills.length > 0 ? definition.skills.join(", ") : "none"}`,
        `Tools: ${definition.tools.length > 0 ? definition.tools.join(", ") : "none"}`,
        `Tool matches: ${selectedTools.length > 0 ? selectedTools.map(({ name, relevance }) => `${name} (${Math.round(relevance * 100)}%)`).join(", ") : "none"}`,
        `Extensions: ${definition.extensions.length > 0 ? definition.extensions.join(", ") : "none"}`,
        `LLM: ${definition.llm ?? "default"}`,
        "",
        "The agent is saved and available for the user in the Agents page. The user can select it in a new message to run it as a specialist agent.",
      ].join("\n");
    } catch (error) {
      console.error("[Create Agent Tool] Failed to create agent:", error);
      return `Error: The agent could not be created. Details: ${error}`;
    }
  },
  {
    name: "create_agent",
    description:
      "Creates and saves a persistent agent from a complete specification composed by the calling assistant. " +
      "When the user asks for an agent, first write a self-contained, detailed specification of the agent to build, then pass that specification here—not the user's raw request. Preserve all explicitly requested details and define the agent's role, scope, workflow, constraints, capabilities, and expected outputs.",
    schema: z.object({
      agentSpecification: z
        .string()
        .trim()
        .min(1)
        .describe("The calling assistant's complete, self-authored specification of the agent to create; do not merely copy the user's raw request."),
    }),
  },
);
