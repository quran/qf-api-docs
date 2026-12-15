import React, { useEffect, useRef } from "react";

import { useLocation } from "@docusaurus/router";

import FormItem from "@theme/ApiDemoPanel/FormItem";
import FormSelect from "@theme/ApiDemoPanel/FormSelect";
import FormTextInput from "@theme/ApiDemoPanel/FormTextInput";
import { useTypedDispatch, useTypedSelector } from "@theme/ApiItem/hooks";

import sharedStyles from "../shared.module.css";
import {
  normalizeSelectOptions,
  prettifyIdentifier,
  resolveServerLabel,
  resolveServerUrl,
} from "../utils";
import { setServer, setServerVariable } from "@theme/ApiDemoPanel/Server/slice";

const PRELIVE_PATTERN = /pre-?live/i;

const isPreliveServer = (option: any) =>
  PRELIVE_PATTERN.test(String(option?.url ?? ""));

function Server() {
  const { pathname } = useLocation();
  const pickedOnThisPage = useRef(false);
  const value = useTypedSelector((state: any) => state.server.value);
  const options = useTypedSelector((state: any) => state.server.options);
  const dispatch = useTypedDispatch();
  const serverOptions = Array.isArray(options) ? options : [];
  // Specs list pre-live first, but pre-live Quran content is limited to
  // surahs 1-2. Pre-live doc pages default to pre-live; all others to
  // production. The theme keeps the last server for the whole session, so a
  // stored server only wins once the reader picks it on this page.
  const preferPrelive = PRELIVE_PATTERN.test(pathname);
  const defaultServer =
    serverOptions.find(
      (option: any) => isPreliveServer(option) === preferPrelive
    ) || serverOptions[0];
  const pickedServer = pickedOnThisPage.current
    ? serverOptions.find((option: any) => option.url === value?.url)
    : undefined;
  const fallbackServer = pickedServer || defaultServer;

  const currentServer =
    value && fallbackServer && value.url === fallbackServer.url
      ? value
      : fallbackServer;
  const handleVariableChange =
    (key: string) =>
    (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      dispatch(
        setServerVariable(JSON.stringify({ key, value: event.target.value }))
      );
    };

  useEffect(() => {
    if (!fallbackServer) {
      return;
    }

    if (!value || value.url !== fallbackServer.url) {
      dispatch(setServer(JSON.stringify(fallbackServer)));
    }
  }, [dispatch, fallbackServer, value]);

  if (!currentServer || serverOptions.length === 0) {
    return null;
  }

  const optionList = normalizeSelectOptions(
    serverOptions.map((option: any, index: number) => ({
      label: resolveServerLabel(option, index),
      value: option.url,
    }))
  );
  const variableEntries = Object.entries(currentServer.variables ?? {});

  return (
    <div className={sharedStyles.section}>
      <h5 className={sharedStyles.sectionTitle}>Environment</h5>
      <p className={sharedStyles.sectionDescription}>
        Choose the server used for the live API request.
      </p>

      <FormItem
        description={
          serverOptions.length > 1
            ? "Switch between the published environments for this endpoint."
            : "This endpoint is served from a single environment."
        }
        label="Environment"
      >
        {serverOptions.length > 1 ? (
          <FormSelect
            onChange={(event: React.ChangeEvent<HTMLSelectElement>) => {
              const nextServer = serverOptions.find(
                (option: any) => option.url === event.target.value
              );

              if (nextServer) {
                pickedOnThisPage.current = true;
                dispatch(setServer(JSON.stringify(nextServer)));
              }
            }}
            options={optionList}
            value={currentServer.url}
          />
        ) : (
          <div className={sharedStyles.readOnlyValue}>
            {resolveServerLabel(currentServer, 0)}
          </div>
        )}
      </FormItem>

      <div className={sharedStyles.urlPreview}>{resolveServerUrl(currentServer)}</div>

      {variableEntries.map(([key, variable]: any) => (
          <FormItem
            description={variable.description}
            helperText={`Server variable: ${key}`}
            key={key}
            label={prettifyIdentifier(key)}
          >
            {Array.isArray(variable.enum) && variable.enum.length > 0 ? (
              <FormSelect
                onChange={handleVariableChange(key)}
                options={variable.enum.map(String)}
                value={String(variable.default ?? "")}
              />
            ) : (
              <FormTextInput
                onChange={handleVariableChange(key)}
                placeholder={variable.description || key}
                value={String(variable.default ?? "")}
              />
            )}
          </FormItem>
        ))}
    </div>
  );
}

export default Server;
