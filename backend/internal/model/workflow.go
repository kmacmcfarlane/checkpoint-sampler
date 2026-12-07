package model

// WorkflowTemplate represents a ComfyUI workflow template with cs_role tags.
type WorkflowTemplate struct {
	Name            string
	Path            string
	Workflow        map[string]interface{}
	Roles           map[string][]string
	ValidationState ValidationState
	Warnings        []string
}

// ValidationState indicates whether a workflow is valid.
type ValidationState string

const (
	ValidationStateValid   ValidationState = "valid"
	ValidationStateInvalid ValidationState = "invalid"
)

// CSRole represents the known cs_role values.
type CSRole string

const (
	CSRoleSaveImage      CSRole = "save_image"
	CSRoleUNETLoader     CSRole = "unet_loader"
	CSRoleCLIPLoader     CSRole = "clip_loader"
	CSRoleVAELoader      CSRole = "vae_loader"
	CSRoleSampler        CSRole = "sampler"
	CSRolePositivePrompt CSRole = "positive_prompt"
	CSRoleNegativePrompt CSRole = "negative_prompt"
	CSRoleShift          CSRole = "shift"
	CSRoleLatentImage    CSRole = "latent_image"
	CSRoleLoraLoader     CSRole = "lora_loader"
	// CSRoleSigmaSplit marks a SplitSigmas node that splits a schedule into a
	// main phase and a polish phase. Its step input is set to
	// item steps minus the node's cs_polish_steps metadata value (S-181).
	CSRoleSigmaSplit CSRole = "sigma_split"
	// CSRolePolishGuider marks the guider used for the polish phase. Its cfg
	// input is set to min(item cfg, the cfg value in the template), so the
	// template's cfg is the polish cap and a cfg of 1 stays 1 throughout (S-181).
	CSRolePolishGuider CSRole = "polish_guider"
)

// Node _meta keys read alongside cs_role.
const (
	// MetaKeyCSRole is the _meta key holding a node's cs_role: a string, or a
	// list of strings when one node carries several roles (S-181).
	MetaKeyCSRole = "cs_role"
	// MetaKeyPolishSteps is the _meta key on a sigma_split node giving how many
	// trailing steps form the polish phase.
	MetaKeyPolishSteps = "cs_polish_steps"
	// MetaKeyPromptJSONPath is the _meta key on a positive_prompt node giving the
	// dot-separated path of the string field a study's prompt prefix is
	// inserted into when the prompt is a JSON object (S-181).
	MetaKeyPromptJSONPath = "cs_prompt_json_path"
)

// KnownCSRoles returns all known cs_role values.
func KnownCSRoles() []CSRole {
	return []CSRole{
		CSRoleSaveImage,
		CSRoleUNETLoader,
		CSRoleCLIPLoader,
		CSRoleVAELoader,
		CSRoleSampler,
		CSRolePositivePrompt,
		CSRoleNegativePrompt,
		CSRoleShift,
		CSRoleLatentImage,
		CSRoleLoraLoader,
		CSRoleSigmaSplit,
		CSRolePolishGuider,
	}
}

// IsKnownRole checks if a role string is a known cs_role.
func IsKnownRole(role string) bool {
	for _, r := range KnownCSRoles() {
		if string(r) == role {
			return true
		}
	}
	return false
}
