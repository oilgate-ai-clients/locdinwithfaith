export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      bookings: {
        Row: {
          amount_paid?: number | null
          appointment_label: string
          appointment_time: string | null
          cal_booking_uid: string | null
          client_change_request: string
          client_change_requested_at: string | null
          client_email: string
          client_name: string
          client_phone: string
          confirmed_at: string | null
          confirmed_by: string | null
          created_at: string
          deposit_amount: number
          duration_minutes: number
          email_updates_opt_in: boolean
          estimated_total: number | null
          hair_photo_paths: string[]
          hair_photo_received_at: string | null
          hair_photo_reminded_at: string | null
          id: string
          notes: string
          payment_choice?: string | null
          proof_path: string | null
          proof_uploaded_at: string | null
          received_notification_sent_at: string | null
          service_name: string
          sms_consent_at: string | null
          sms_updates_opt_in: boolean
          source: string
          status: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount_paid?: number | null
          appointment_label?: string
          appointment_time?: string | null
          booking_access_token_expires_at?: string | null
          booking_access_token_hash?: string | null
          cal_booking_uid?: string | null
          client_change_request?: string
          client_change_requested_at?: string | null
          client_email: string
          client_name?: string
          client_phone?: string
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          deposit_amount?: number
          duration_minutes?: number
          email_updates_opt_in?: boolean
          estimated_total?: number | null
          hair_photo_paths?: string[]
          hair_photo_received_at?: string | null
          hair_photo_reminded_at?: string | null
          id?: string
          notes?: string
          payment_choice?: string | null
          proof_path?: string | null
          proof_uploaded_at?: string | null
          received_notification_sent_at?: string | null
          service_name?: string
          sms_consent_at?: string | null
          sms_updates_opt_in?: boolean
          source?: string
          status?: string
          user_id?: string | null
        }
        Update: {
          amount_paid?: number | null
          appointment_label?: string
          appointment_time?: string | null
          booking_access_token_expires_at?: string | null
          booking_access_token_hash?: string | null
          cal_booking_uid?: string | null
          client_change_request?: string
          client_change_requested_at?: string | null
          client_email?: string
          client_name?: string
          client_phone?: string
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          deposit_amount?: number
          duration_minutes?: number
          email_updates_opt_in?: boolean
          estimated_total?: number | null
          hair_photo_paths?: string[]
          hair_photo_received_at?: string | null
          hair_photo_reminded_at?: string | null
          id?: string
          notes?: string
          payment_choice?: string | null
          proof_path?: string | null
          proof_uploaded_at?: string | null
          received_notification_sent_at?: string | null
          service_name?: string
          sms_consent_at?: string | null
          sms_updates_opt_in?: boolean
          source?: string
          status?: string
          user_id?: string | null
        }
        Relationships: []
      }
      client_photos: {
        Row: {
          caption: string
          category: string
          created_at: string
          id: string
          public_url: string
          storage_path: string
          user_email: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          caption?: string
          category?: string
          created_at?: string
          id?: string
          public_url: string
          storage_path: string
          user_email?: string
          user_id?: string
        }
        Update: {
          caption?: string
          category?: string
          created_at?: string
          id?: string
          public_url?: string
          storage_path?: string
          user_email?: string
          user_id?: string
        }
        Relationships: []
      }
      client_profiles: {
        Row: {
          email_updates_opt_in: boolean
          full_name: string
          notes: string
          phone: string
          preferred_service: string
          sms_consent_at: string | null
          sms_updates_opt_in: boolean
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          email_updates_opt_in?: boolean
          full_name?: string
          notes?: string
          phone?: string
          preferred_service?: string
          sms_consent_at?: string | null
          sms_updates_opt_in?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          email_updates_opt_in?: boolean
          full_name?: string
          notes?: string
          phone?: string
          preferred_service?: string
          sms_consent_at?: string | null
          sms_updates_opt_in?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      decision_answers: {
        Row: {
          answer: NonNullable<Json>
          question_key: string
          updated_at: string
          updated_by: string
        }
        ComputedFields: never
        Insert: {
          answer?: NonNullable<Json>
          question_key: string
          updated_at?: string
          updated_by?: string
        }
        Update: {
          answer?: NonNullable<Json>
          question_key?: string
          updated_at?: string
          updated_by?: string
        }
        Relationships: []
      }
      reviews: {
        Row: {
          author_name: string
          comment: string
          created_at: string
          id: string
          rating: number
          reviewed_at: string | null
          reviewed_by: string | null
          service_name: string
          source: string
          source_ref: string | null
          status: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          author_name: string
          comment?: string
          created_at?: string
          id?: string
          rating: number
          reviewed_at?: string | null
          reviewed_by?: string | null
          service_name?: string
          source?: string
          source_ref?: string | null
          status?: string
          user_id?: string | null
        }
        Update: {
          author_name?: string
          comment?: string
          created_at?: string
          id?: string
          rating?: number
          reviewed_at?: string | null
          reviewed_by?: string | null
          service_name?: string
          source?: string
          source_ref?: string | null
          status?: string
          user_id?: string | null
        }
        Relationships: []
      }
      site_images: {
        Row: {
          slot: string
          updated_at: string
          url: string
        }
        ComputedFields: never
        Insert: {
          slot: string
          updated_at?: string
          url: string
        }
        Update: {
          slot?: string
          updated_at?: string
          url?: string
        }
        Relationships: []
      }
      site_settings: {
        Row: {
          key: string
          updated_at: string
          value: string
        }
        ComputedFields: never
        Insert: {
          key: string
          updated_at?: string
          value?: string
        }
        Update: {
          key?: string
          updated_at?: string
          value?: string
        }
        Relationships: []
      }
      studio_admins: {
        Row: {
          email: string
        }
        ComputedFields: never
        Insert: {
          email: string
        }
        Update: {
          email?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      admin_email_allowed: { Args: { p_email: string }; Returns: boolean }
      attach_deposit_proof: {
        Args: { p_access_token?: string | null; p_booking_id: string; p_proof_path: string }
        Returns: boolean
      }
      attach_hair_photo: {
        Args: { p_access_token?: string | null; p_booking_id: string; p_path: string }
        Returns: boolean
      }
      booking_busy_intervals: {
        Args: { p_month: string }
        Returns: {
          ends_at: string
          starts_at: string
        }[]
      }
      is_studio_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      request_client_booking_change: {
        Args: { p_booking_id: string; p_note: string }
        Returns: boolean
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
