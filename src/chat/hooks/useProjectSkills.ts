import {
  useCallback,
  useEffect,
  useState,
} from 'react';

import {
  deleteSkill as deleteSkillFile,
  loadProjectSkills,
  saveSkill,
} from '../services/skills/projectSkillService';

import type {
  InvalidSkillDirectory,
  ProjectSkillFile,
  SkillsSource,
} from '../types/skill';
import { DESKTOP_RESOURCES_CHANGED } from '../../automation/desktop-events';

type UseProjectSkillsResult = {
  skills: ProjectSkillFile[];

  invalidSkills:
    InvalidSkillDirectory[];

  skillsDirectory: string;
  source: SkillsSource;

  isLoading: boolean;
  isSaving: boolean;
  error: string | null;

  reloadSkills: () => Promise<void>;

  updateSkill: (
    skillFile: ProjectSkillFile,
  ) => Promise<ProjectSkillFile>;
  deleteSkill: (skillFile: ProjectSkillFile) => Promise<void>;
};
function getErrorMessage(
  error: unknown,
): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

export function useProjectSkills(): UseProjectSkillsResult {
  const [
    skills,
    setSkills,
  ] = useState<ProjectSkillFile[]>([]);

  const [
    invalidSkills,
    setInvalidSkills,
  ] = useState<
    InvalidSkillDirectory[]
  >([]);

  const [
    skillsDirectory,
    setSkillsDirectory,
  ] = useState('');

  const [
    source,
    setSource,
  ] = useState<SkillsSource>('global');

  const [
    isLoading,
    setIsLoading,
  ] = useState(false);

  const [
    isSaving,
    setIsSaving,
  ] = useState(false);

  const [
    error,
    setError,
  ] = useState<string | null>(
    null,
  );

  const reloadSkills =
    useCallback(async () => {
      setIsLoading(true);
      setError(null);

      try {
        /*
         * Skills are always loaded from:
         *
         * BaseDirectory.AppData/skills
         */
        const result =
          await loadProjectSkills();

        setSkills(result.skills);

        setInvalidSkills(
          result.invalidSkills,
        );

        setSkillsDirectory(
          result.directoryPath,
        );

        setSource(result.source);
      } catch (loadError) {
        console.error(
          '[Skills] Failed to load skills:',
          loadError,
        );

        setSkills([]);
        setInvalidSkills([]);

        setError(
          getErrorMessage(
            loadError,
          ),
        );
      } finally {
        setIsLoading(false);
      }
    }, []);

  useEffect(() => {
    const refresh = () => { void reloadSkills(); };
    refresh();
    window.addEventListener(DESKTOP_RESOURCES_CHANGED, refresh);
    return () => window.removeEventListener(DESKTOP_RESOURCES_CHANGED, refresh);
  }, [reloadSkills]);

  const updateSkill =
    useCallback(
      async (
        skillFile: ProjectSkillFile,
      ): Promise<ProjectSkillFile> => {
        setIsSaving(true);
        setError(null);

        try {
          const savedSkill =
            await saveSkill(
              skillFile,
            );

          setSkills(
            (currentSkills) =>
              currentSkills
                .map(
                  (currentSkill) =>
                    currentSkill
                      .directoryPath ===
                    savedSkill
                      .directoryPath
                      ? savedSkill
                      : currentSkill,
                )
                .sort(
                  (first, second) =>
                    first.skill.name.localeCompare(
                      second.skill.name,
                      undefined,
                      {
                        sensitivity:
                          'base',
                      },
                    ),
                ),
          );

          return savedSkill;
        } catch (saveError) {
          const message =
            getErrorMessage(
              saveError,
            );

          console.error(
            '[Skills] Failed to save skill:',
            saveError,
          );

          setError(message);

          throw saveError;
        } finally {
          setIsSaving(false);
        }
      },
      [],
    );

  const deleteSkill = useCallback(async (skillFile: ProjectSkillFile): Promise<void> => {
    setIsSaving(true);
    setError(null);
    try {
      await deleteSkillFile(skillFile);
      setSkills((current) => current.filter((item) => item.directoryPath !== skillFile.directoryPath));
    } catch (deleteError) {
      const message = getErrorMessage(deleteError);
      setError(message);
      throw deleteError;
    } finally {
      setIsSaving(false);
    }
  }, []);

  return {
    skills,
    invalidSkills,
    skillsDirectory,
    source,
    isLoading,
    isSaving,
    error,
    reloadSkills,
    updateSkill,
    deleteSkill,
  };
}
