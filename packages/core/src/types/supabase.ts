export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export interface Database {
  public: {
    Tables: {
      data_sources: {
        Row: {
          id: string;
          owner_id: string;
          name: string;
          description: string | null;
          connector_type: "trustgraph" | "wikidata";
          connector_config: Json | null;
          visualization_settings: Json;
          created_at: string | null;
          updated_at: string | null;
          node_count: number | null;
          link_count: number | null;
        };
        Insert: {
          id?: string;
          owner_id: string;
          name: string;
          description?: string | null;
          connector_type?: "trustgraph" | "wikidata";
          connector_config?: Json | null;
          visualization_settings?: Json;
          created_at?: string | null;
          updated_at?: string | null;
          node_count?: number | null;
          link_count?: number | null;
        };
        Update: {
          id?: string;
          owner_id?: string;
          name?: string;
          description?: string | null;
          connector_type?: "trustgraph" | "wikidata";
          connector_config?: Json | null;
          visualization_settings?: Json;
          created_at?: string | null;
          updated_at?: string | null;
          node_count?: number | null;
          link_count?: number | null;
        };
        Relationships: [];
      };
      ontology_packs: {
        Row: {
          id: string;
          tenant_id: string;
          owner_id: string;
          slug: string;
          name: string;
          description: string | null;
          visibility: string;
          forked_from_pack_id: string | null;
          forked_from_version_id: string | null;
          current_version_id: string | null;
          created_at: string;
          updated_at: string;
          deleted_at: string | null;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          owner_id: string;
          slug: string;
          name: string;
          description?: string | null;
          visibility?: string;
          forked_from_pack_id?: string | null;
          forked_from_version_id?: string | null;
          current_version_id?: string | null;
          created_at?: string;
          updated_at?: string;
          deleted_at?: string | null;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          owner_id?: string;
          slug?: string;
          name?: string;
          description?: string | null;
          visibility?: string;
          forked_from_pack_id?: string | null;
          forked_from_version_id?: string | null;
          current_version_id?: string | null;
          created_at?: string;
          updated_at?: string;
          deleted_at?: string | null;
        };
        Relationships: [];
      };
      ontology_pack_versions: {
        Row: {
          id: string;
          pack_id: string;
          version: string;
          status: string;
          serialized_ontology: Json;
          runtime_config: Json;
          content_hash: string;
          parent_version_id: string | null;
          published_by: string | null;
          published_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          pack_id: string;
          version: string;
          status?: string;
          serialized_ontology: Json;
          runtime_config?: Json;
          content_hash: string;
          parent_version_id?: string | null;
          published_by?: string | null;
          published_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          pack_id?: string;
          version?: string;
          status?: string;
          serialized_ontology?: Json;
          runtime_config?: Json;
          content_hash?: string;
          parent_version_id?: string | null;
          published_by?: string | null;
          published_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      ontology_pack_sessions: {
        Row: {
          id: string;
          tenant_id: string;
          owner_id: string;
          pack_id: string | null;
          base_version_id: string | null;
          title: string;
          serialized_draft: Json;
          editor_state: Json;
          last_saved_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          owner_id: string;
          pack_id?: string | null;
          base_version_id?: string | null;
          title: string;
          serialized_draft?: Json;
          editor_state?: Json;
          last_saved_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          owner_id?: string;
          pack_id?: string | null;
          base_version_id?: string | null;
          title?: string;
          serialized_draft?: Json;
          editor_state?: Json;
          last_saved_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      pipeline_runs: {
        Row: {
          id: string;
          tenant_id: string;
          data_source_id: string;
          owner_id: string;
          kind: string;
          status: string;
          requested_by: string;
          queued_at: string | null;
          started_at: string | null;
          completed_at: string | null;
          error: string | null;
          resolved_ontology_snapshot: Json | null;
          runtime_config_snapshot: Json | null;
          entity_count_before: number | null;
          results_snapshot: Json | null;
          data_deleted_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tenant_id: string;
          data_source_id: string;
          owner_id: string;
          kind?: string;
          status?: string;
          requested_by: string;
          queued_at?: string | null;
          started_at?: string | null;
          completed_at?: string | null;
          error?: string | null;
          resolved_ontology_snapshot?: Json | null;
          runtime_config_snapshot?: Json | null;
          entity_count_before?: number | null;
          results_snapshot?: Json | null;
          data_deleted_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tenant_id?: string;
          data_source_id?: string;
          owner_id?: string;
          kind?: string;
          status?: string;
          requested_by?: string;
          queued_at?: string | null;
          started_at?: string | null;
          completed_at?: string | null;
          error?: string | null;
          resolved_ontology_snapshot?: Json | null;
          runtime_config_snapshot?: Json | null;
          entity_count_before?: number | null;
          results_snapshot?: Json | null;
          data_deleted_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      pipeline_run_documents: {
        Row: {
          run_id: string;
          document_id: string;
        };
        Insert: {
          run_id: string;
          document_id: string;
        };
        Update: {
          run_id?: string;
          document_id?: string;
        };
        Relationships: [];
      };
      pipeline_run_pack_versions: {
        Row: {
          run_id: string;
          pack_version_id: string;
          order_index: number;
        };
        Insert: {
          run_id: string;
          pack_version_id: string;
          order_index?: number;
        };
        Update: {
          run_id?: string;
          pack_version_id?: string;
          order_index?: number;
        };
        Relationships: [];
      };
      pipeline_run_jobs: {
        Row: {
          id: string;
          run_id: string;
          processing_id: string;
          document_id: string;
          trustgraph_flow_id: string;
          collection: string;
          status: string;
          queued_at: string;
          updated_at: string;
          error: string | null;
        };
        Insert: {
          id?: string;
          run_id: string;
          processing_id: string;
          document_id: string;
          trustgraph_flow_id: string;
          collection: string;
          status?: string;
          queued_at?: string;
          updated_at?: string;
          error?: string | null;
        };
        Update: {
          id?: string;
          run_id?: string;
          processing_id?: string;
          document_id?: string;
          trustgraph_flow_id?: string;
          collection?: string;
          status?: string;
          queued_at?: string;
          updated_at?: string;
          error?: string | null;
        };
        Relationships: [];
      };
      ask_usage: {
        Row: { user_id: string; month: string; questions: number; calls: number };
        Insert: { user_id: string; month: string; questions?: number; calls?: number };
        Update: { questions?: number; calls?: number };
        Relationships: [];
      };
      pro_interest: {
        Row: { user_id: string; asked_at: string };
        Insert: { user_id: string; asked_at?: string };
        Update: { asked_at?: string };
        Relationships: [];
      };
    };
    Views: Record<never, never>;
    Functions: {
      ask_begin: { Args: { p_user: string; p_question: boolean }; Returns: Json };
      ask_spend: { Args: { p_user: string; p_input: number; p_output: number; p_cost: number }; Returns: undefined };
      ask_state: { Args: { p_user: string }; Returns: Json };
      ask_take: {
        Args: { p_user: string; p_question: boolean; p_question_limit: number; p_call_limit: number };
        Returns: string;
      };
      ask_give_back: { Args: { p_user: string }; Returns: undefined };
      // Finds non-deleted packs whose current version's serialized_ontology contains a class with the given URI.
      search_packs_by_class: {
        Args: { class_uri: string };
        Returns: Database["public"]["Tables"]["ontology_packs"]["Row"][];
      };
    };
  };
}
